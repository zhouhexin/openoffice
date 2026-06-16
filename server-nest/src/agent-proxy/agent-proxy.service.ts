import { Injectable } from '@nestjs/common';
import * as path from 'path';
import * as fs from 'fs';

const FILE_EDIT_PROMPT = `
## 文件编辑能力

当用户要求修改当前打开的文件时，你可以输出结构化编辑指令。用户说"这个表""这页""当前"时，参考 activeView 确定具体对象。

### 输出格式
在你的回复中嵌入如下代码块（必须使用 file-edit 语言标记）：

\`\`\`file-edit
{"operations":[{"action":"replace_text","find":"旧文本","replace":"新文本"}]}
\`\`\`

### Word文档 (docx/doc) 可用操作
- replace_text: {"action":"replace_text","find":"旧文本","replace":"新文本"}
- add_paragraph: {"action":"add_paragraph","text":"新段落","style":"Normal|Heading1|Heading2"}
- add_table: {"action":"add_table","rows":[["列1","列2"],["数据1","数据2"]]}

### Excel表格 (xlsx/xls/csv) 可用操作
- set_cell: {"action":"set_cell","sheet":"Sheet1","cell":"A1","value":"新值"}
- set_range: {"action":"set_range","sheet":"Sheet1","range":"A1:C3","values":[[1,2,3]]}
- set_formula: {"action":"set_formula","sheet":"Sheet1","cell":"B10","formula":"=SUM(B2:B9)"}
- set_chart_value: {"action":"set_chart_value","chartIndex":0,"seriesIndex":0,"pointIndex":0,"value":100}

### PPT演示文稿 (pptx/ppt) 可用操作
- replace_text: {"action":"replace_text","find":"旧文本","replace":"新文本"}
- set_slide_text: {"action":"set_slide_text","slideIndex":0,"shapeIndex":0,"text":"新内容"}

### PDF文档 (pdf) 可用操作
- PDF 文件为只读，不支持直接编辑。但你可以：
  - 提取文本和表格内容进行分析
  - 将分析结果导出为 Word/Excel（使用 file-generate）
  - 回答用户关于 PDF 内容的问题

### 规则
1. 先用文字说明你要做什么修改，再输出 file-edit 代码块
2. 每个代码块可包含多个 operations
3. 修改图表数据时，需要根据文件内容中的图表数据来确定正确的 seriesIndex 和 pointIndex
`;

const FILE_GENERATE_PROMPT = `
## 文件生成能力

当用户要求根据分析结果生成新文件（如"把PPT内容整理成Word""导出为Excel"）时，输出 file-generate 代码块。

### Word文档生成格式
\`\`\`file-generate
{
  "fileName": "分析报告.docx",
  "type": "docx",
  "docxContent": {
    "sections": [
      {"type": "heading", "level": 1, "text": "报告标题"},
      {"type": "paragraph", "text": "正文内容"},
      {"type": "table", "rows": [["列1","列2"],["数据1","数据2"]]},
      {"type": "list", "items": ["要点一","要点二"], "ordered": false}
    ]
  }
}
\`\`\`

### Excel文件生成格式
\`\`\`file-generate
{
  "fileName": "数据汇总.xlsx",
  "type": "xlsx",
  "xlsxContent": {
    "sheets": [
      {"name": "汇总表", "headers": ["部门","金额","占比"], "data": [["销售部",100000,"45%"]]}
    ]
  }
}
\`\`\`
`;

@Injectable()
export class AgentProxyService {
  private readonly skillsDir: string;

  constructor() {
    this.skillsDir = path.resolve(__dirname, '../../../../skills');
  }

  private loadFileSkill(ext: string): string {
    if (!ext) return '';
    const extMap: Record<string, string> = {
      docx: 'document-editing', doc: 'document-editing',
      xlsx: 'spreadsheet-editing', xls: 'spreadsheet-editing', xlsm: 'spreadsheet-editing',
      csv: 'spreadsheet-editing', tsv: 'spreadsheet-editing',
      pptx: 'presentation-editing', ppt: 'presentation-editing',
      pdf: 'pdf-processing',
    };
    const skillName = extMap[ext.toLowerCase()];
    if (!skillName) return '';
    const skillPath = path.join(this.skillsDir, skillName, 'SKILL.md');
    if (fs.existsSync(skillPath)) {
      return fs.readFileSync(skillPath, 'utf-8');
    }
    return '';
  }

  buildFileSystemPrompt(fileExt?: string, fileName?: string): string {
    let prompt = '';

    prompt += FILE_EDIT_PROMPT;
    prompt += '\n';
    prompt += FILE_GENERATE_PROMPT;
    prompt += '\n';

    if (fileExt) {
      const skill = this.loadFileSkill(fileExt);
      if (skill) {
        prompt += `\n## 当前文件编辑技能（${fileName || fileExt} 专属）\n\n${skill}\n\n`;
      }
    }

    return prompt;
  }

  async chat(
    agentId: string,
    messages: any[],
    opts: {
      userId?: string;
      userMemoryPrompt?: string;
      fileExt?: string;
      fileName?: string;
      activeView?: any;
      stream?: boolean;
      apiUrl: string;
      apiKey: string;
    },
  ) {
    const { apiUrl, apiKey, userMemoryPrompt, fileExt, fileName, activeView, stream = false } = opts;

    const fileSystemPrompt = this.buildFileSystemPrompt(fileExt, fileName);
    const extraSystemParts: string[] = [];

    if (userMemoryPrompt) extraSystemParts.push(userMemoryPrompt);
    if (fileSystemPrompt) extraSystemParts.push(fileSystemPrompt);
    if (activeView) {
      extraSystemParts.push(`\n## 当前打开的文件\n\n${JSON.stringify(activeView, null, 2)}\n`);
    }

    const extraSystem = extraSystemParts.join('\n');

    const enrichedMessages = [...messages];
    if (extraSystem && enrichedMessages.length > 0) {
      const firstUser = enrichedMessages.findIndex((m) => m.role === 'user');
      if (firstUser >= 0) {
        enrichedMessages[firstUser] = {
          ...enrichedMessages[firstUser],
          content: `${extraSystem}\n\n---\n\n${enrichedMessages[firstUser].content}`,
        };
      }
    }

    const response = await fetch(`${apiUrl}/open/v1/agents/${agentId}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ messages: enrichedMessages, stream }),
    });

    return response;
  }

  getAgentConfig() {
    return {
      apiUrl: process.env.AGENT_API_URL || 'http://localhost:5715',
      apiKey: process.env.AGENT_API_KEY || '',
    };
  }
}

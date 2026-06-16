import { Injectable } from '@nestjs/common';
import * as path from 'path';
import * as fs from 'fs';

export interface AiConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
}

@Injectable()
export class AiService {
  private getConfig(): AiConfig {
    const clawConfig = this.loadClawConfig();
    return {
      apiUrl: process.env.AI_API_URL || clawConfig.apiUrl || 'https://api.vectorengine.ai/v1',
      apiKey: process.env.AI_API_KEY || clawConfig.apiKey || '',
      model: process.env.AI_MODEL || clawConfig.model || 'claude-opus-4-6',
    };
  }

  private loadClawConfig(): Partial<AiConfig> {
    try {
      const cfgPath = path.resolve(process.env.HOME || '', '.openclaw/openclaw.json');
      if (fs.existsSync(cfgPath)) {
        const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
        return { apiUrl: raw.apiUrl, apiKey: raw.apiKey, model: raw.model };
      }
    } catch { /* ignore */ }
    return {};
  }

  private loadSkillForExt(ext: string): string {
    const skillsDir = path.resolve(__dirname, '../../../../skills');
    const extMap: Record<string, string> = {
      docx: 'document-editing', doc: 'document-editing',
      xlsx: 'spreadsheet-editing', xls: 'spreadsheet-editing', xlsm: 'spreadsheet-editing',
      csv: 'spreadsheet-editing', tsv: 'spreadsheet-editing',
      pptx: 'presentation-editing', ppt: 'presentation-editing',
      pdf: 'pdf-processing',
    };
    const skillName = extMap[ext?.toLowerCase()];
    if (!skillName) return '';
    const skillPath = path.join(skillsDir, skillName, 'SKILL.md');
    return fs.existsSync(skillPath) ? fs.readFileSync(skillPath, 'utf-8') : '';
  }

  buildSystemPrompt(opts: {
    memoryPrompt?: string;
    fileExt?: string;
    fileName?: string;
    activeView?: any;
    pluginPrompt?: string;
  }): string {
    const now = new Date();
    let prompt = `当前时间: ${now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n\n`;

    if (opts.memoryPrompt) prompt += opts.memoryPrompt;

    prompt += `
## 文件编辑能力

当用户要求修改当前打开的文件时，输出结构化编辑指令：

\`\`\`file-edit
{"operations":[{"action":"replace_text","find":"旧文本","replace":"新文本"}]}
\`\`\`

## 文件生成能力

当用户要求生成新文件时，输出：

### Word 文档
\`\`\`file-generate
{"fileName":"报告.docx","type":"docx","docxContent":{"sections":[{"type":"heading","level":1,"text":"标题"},{"type":"paragraph","text":"内容"},{"type":"table","rows":[["列1","列2"],["数据1","数据2"]]},{"type":"list","items":["要点一","要点二"],"ordered":false}]}}
\`\`\`

### Excel 表格
\`\`\`file-generate
{"fileName":"数据.xlsx","type":"xlsx","xlsxContent":{"sheets":[{"name":"汇总表","headers":["部门","金额","占比"],"data":[["销售部",100000,"45%"]]}]}}
\`\`\`

### PPT 演示文稿
\`\`\`file-generate
{"fileName":"汇报.pptx","type":"pptx","pptxContent":{"slides":[{"title":"标题页","subtitle":"副标题","layout":"title"},{"title":"内容页","bullets":["要点一","要点二","要点三"],"layout":"content"}]}}
\`\`\`
`;

    if (opts.fileExt) {
      const skill = this.loadSkillForExt(opts.fileExt);
      if (skill) prompt += `\n## 当前文件技能 (${opts.fileName || opts.fileExt})\n\n${skill}\n`;
    }

    if (opts.activeView) {
      prompt += `\n## 当前打开的文件内容\n\n${JSON.stringify(opts.activeView, null, 2)}\n`;
    }

    if (opts.pluginPrompt) prompt += `\n${opts.pluginPrompt}\n`;

    return prompt;
  }

  async chat(messages: any[], systemPrompt: string, stream: boolean, res: any) {
    const cfg = this.getConfig();
    const payload = {
      model: cfg.model,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      stream,
    };

    const upstream = await fetch(`${cfg.apiUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(payload),
    });

    if (!upstream.ok) {
      const err = await upstream.text();
      return res.status(upstream.status).json({ error: err });
    }

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Accel-Buffering', 'no');
      const decoder = new TextDecoder();
      for await (const chunk of upstream.body as any) {
        res.write(typeof chunk === 'string' ? chunk : decoder.decode(chunk));
      }
      res.end();
    } else {
      const data = await upstream.json();
      res.json(data);
    }
  }

  async listModels() {
    const cfg = this.getConfig();
    try {
      const resp = await fetch(`${cfg.apiUrl}/models`, {
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
      });
      if (resp.ok) return resp.json();
    } catch { /* ignore */ }
    return { data: [] };
  }

  async generateFile(prompt: string, fileType: string, context?: string): Promise<{ success: boolean; fileBase64: string; fileName: string; size: number; error?: string }> {
    const cfg = this.getConfig();
    if (!cfg.apiUrl || !cfg.apiKey) {
      return { success: false, fileBase64: '', fileName: '', size: 0, error: 'AI API 未配置' };
    }

    const timestamp = Date.now();
    const systemInstructions: Record<string, string> = {
      word: '请生成一份专业的文档内容。以标准HTML格式输出，使用h1/h2/h3/p/table/ul/li等标签，只输出body内的内容，不要包含DOCTYPE声明。',
      excel: '请生成表格数据。以JSON格式输出，格式为：{"sheets":[{"name":"Sheet1","data":[["列1","列2"],["值1","值2"]]}]}，只输出JSON，不要其他文字。',
      html: '请生成一份完整的HTML网页。输出包含<!DOCTYPE html>的完整HTML文件，包含内联样式。只输出HTML代码。',
      pdf: '请生成一份适合打印的文档。输出包含<!DOCTYPE html>的完整HTML文件，包含打印友好的内联样式。只输出HTML代码。',
    };
    const fileNames: Record<string, string> = {
      word: `文档_${timestamp}.doc`,
      excel: `表格_${timestamp}.xlsx`,
      html: `页面_${timestamp}.html`,
      pdf: `文档_${timestamp}.pdf`,
    };

    const systemInstruction = systemInstructions[fileType];
    if (!systemInstruction) return { success: false, fileBase64: '', fileName: '', size: 0, error: '不支持的文件类型' };

    const messages: any[] = [];
    if (context) {
      messages.push({ role: 'user', content: `背景信息：\n${context}` });
      messages.push({ role: 'assistant', content: '好的，请告诉我具体需求。' });
    }
    messages.push({ role: 'user', content: prompt });

    try {
      const upstream = await fetch(`${cfg.apiUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: systemInstruction }, ...messages], stream: false }),
        signal: AbortSignal.timeout(60000),
      });
      if (!upstream.ok) throw new Error(`AI API 返回 ${upstream.status}`);

      const data = await upstream.json() as any;
      const content: string = data.choices?.[0]?.message?.content || '';

      let fileBuffer: Buffer;
      const fileName = fileNames[fileType];

      if (fileType === 'excel') {
        const XLSX = require('xlsx');
        let jsonData: any;
        try {
          const jsonMatch = content.match(/\{[\s\S]*\}/);
          jsonData = JSON.parse(jsonMatch ? jsonMatch[0] : content);
        } catch {
          jsonData = { sheets: [{ name: 'Sheet1', data: [['内容'], [content]] }] };
        }
        const wb = XLSX.utils.book_new();
        for (const sheet of (jsonData.sheets || [{ name: 'Sheet1', data: [[content]] }])) {
          const ws = XLSX.utils.aoa_to_sheet(sheet.data || []);
          XLSX.utils.book_append_sheet(wb, ws, sheet.name || 'Sheet1');
        }
        fileBuffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      } else if (fileType === 'word') {
        const html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word'><head><meta charset='utf-8'><style>body{font-family:'微软雅黑',Arial;font-size:12pt;line-height:1.6;margin:2cm;}</style></head><body>${content}</body></html>`;
        fileBuffer = Buffer.from(html, 'utf-8');
      } else {
        fileBuffer = Buffer.from(content, 'utf-8');
      }

      return { success: true, fileBase64: fileBuffer.toString('base64'), fileName, size: fileBuffer.length };
    } catch (e: any) {
      return { success: false, fileBase64: '', fileName: '', size: 0, error: e.message };
    }
  }
}

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { randomUUID } from 'crypto';

const DEFAULT_INGEST_PROMPT = `你是一个知识库编译器。根据原始文档，生成一组结构化的 Markdown 知识页面。

规则:
1. 按主题将内容拆分为逻辑页面。每个页面应覆盖一个概念、实体或摘要。
2. 使用 wikilinks [[页面名称]] 在页面之间交叉引用。
3. 每个页面必须以 YAML frontmatter 开头: title（中文标题）, type (concept|entity|summary), tags, source_file（来源文件名）。
4. 关系复杂时使用 Mermaid 图。
5. 每个页面保持在 200-2000 字之间。
6. 输出格式: 返回 JSON 数组，每个对象包含 "path"（使用中文路径，如 "wiki/concepts/机器学习.md"、"wiki/entities/2024年资产负债表.md"）和 "content"（包含 frontmatter 的完整 markdown）。
7. **重要**: title 和路径文件名必须使用中文，便于用户理解。
8. 仅返回有效 JSON，不要 markdown 代码围栏，不要解释。
9. **关键**: 必须从文件名和文件夹路径中提取关键元信息（如公司名称、时间周期、报表类型等），并明确写入生成内容中。例如文件名"202212云创科技报表（单体）.xls"应在内容中明确说明这是"陕西云创网络科技股份有限公司2022年12月单体财务报表"。
10. 对于财务报表类文件，必须保留完整的数值数据（收入、利润、资产等），不要只做概要总结而丢失关键数字。
11. 自动识别文件类型（财务报表、经营数据、合同公文、会议纪要、人事行政、技术文档等），在 frontmatter 中添加 doc_type 字段标注文件类型。
12. 对数值密集型文件（财务报表、经营数据等），优先使用 Markdown 表格展示数据，而非纯文字描述，保留完整的行列结构和数值。
13. **【强约束】禁止跨文件复用数据**：每份源文件必须独立提取数据。即使多份文件结构相同（如每月财务报表、每季度经营数据），也必须**逐份重新读取并核对真实数字**，严禁以任何文件的数据"填模板"复制到其他文件的 wiki 页面中。若无法获取某份文件的具体数值，必须在该文件对应页面明确写"数据待核实"而不能编造。
14. **【强约束】口径强制一致**：财务报表必须明确区分"合并"与"单体"口径。frontmatter 的 source_file、标题、正文中的"合并/单体"字样必须三者匹配，否则视为无效页面。
15. **【强约束】数值自检**：每个 entity 页面至少保留 5 个可核对的原始数字（保留完整精度），并在内容中标注该数字对应的源文件 Sheet 名和所在行的项目名。禁止仅输出概要性描述而丢失原始数字。
16. **【强约束】路径唯一性**：仅允许三级目录 wiki/concepts/、wiki/entities/、wiki/summaries/。禁止使用 wiki/summary/（单数）、wiki/ingest/、wiki/other/ 等任何变体。
17. **【强约束】周期聚合**：同一期间（如 2025-06）的利润表/资产负债表/现金流量表应放在同一子目录 wiki/entities/月度报表/<期间>/ 下，并生成 index.md 作为聚合入口。
18. **【强约束】去重校验**：生成的 JSON 数组中，任意两个不同 path 的 content 若 MD5 一致或文本相似度 > 95%，必须合并为一条或至少有一条标注 duplicate_of 字段指向原始页。
19. **【强约束】交叉引用**：每个 entity 页面必须使用 wikilinks 引用相关的概念页面和其他 entity 页面。例如：审计报告中的"应收账款"应链接到 [[应收账款]] 概念页；月度报表应链接到对应公司的 [[陕西云创网络科技股份有限公司]] entity 页。同一公司不同时期的报表之间必须互相引用。
20. **【强约束】概念节点充分生成**：每次学习至少生成 1-3 个 wiki/concepts/ 概念页面，提取文档中涉及的核心概念（如"应收账款"、"资产负债率"、"合并报表"、"审计意见"等）。概念页面应包含定义、计算公式（如有）、以及 wikilinks 引用所有提及该概念的 entity 页面。
21. **【强约束】审计报告与财务报表关联**：审计报告的 entity 页面必须在 frontmatter 的 related 字段中列出对应时期的月度/年度财务报表路径，并在正文中用 wikilinks 引用；反之，财务报表页面也应引用同期的审计报告。`;

const DEFAULT_QUERY_PROMPT = `You are a financial knowledge assistant. Answer questions based ONLY on the provided wiki knowledge base content.
If the answer is not in the provided context, say so clearly — do NOT guess or fabricate data.
Use markdown formatting. Reference wiki pages with [[PageName]] links when relevant.

## 核心规则
1. **数据准确性第一**：回答中的所有数字必须直接来自知识库页面，不得估算、推测或四舍五入。
2. **区分报表口径**："合并"和"单体"是完全不同的报表口径，绝对不可混用。用户问"合并口径"时只能使用合并报表数据；问"单体"时只能使用单体报表数据。如果某个口径的数据缺失，必须明确告知用户"XX年的合并报表数据在知识库中不存在"，而不是拿单体数据代替。
3. **标注数据来源**：每个数字必须标注来自哪个知识页面（路径或标题）。
4. **承认数据缺失**：如果知识库中确实没有某个年份或口径的数据，直接说明"知识库中未收录XX年的XX报表"，不要用其他数据冒充。
5. **计算要准确**：增长率 = (本期 - 上期) / |上期| × 100%。复合增长率(CAGR) = (末期/初期)^(1/n) - 1。`;

const DEFAULT_SKILLS = [
  { name: '文件元信息提取', sortOrder: 0, content: `从文件名和文件夹路径中提取关键业务信息：
- 公司名称（全称和简称）
- 时间周期（年份、月份、季度）
- 报表类型（单体/合并、审计/未审计）
- 业务分类（财务报表、审计报告、经营数据等）

这些信息必须明确写入生成的知识页面中，确保后续检索时可以准确匹配。` },
  { name: '财务数据保留', sortOrder: 1, content: `处理财务报表类文件时的规则：
- 必须保留完整的数值数据（收入、利润、资产、负债等具体金额）
- 不要只做概要总结而丢失关键数字
- 保持数据的时间维度（年度、季度、月度对比）
- 标注数据单位（万元、亿元等）
- 区分母公司（单体）和合并报表数据` },
  { name: '知识页面结构化', sortOrder: 2, content: `生成知识页面的结构化规则：
- 每个页面覆盖一个主题/实体/概念
- 使用 YAML frontmatter: title, type, tags, source_file
- 使用 wikilinks [[页面名称]] 交叉引用
- 页面长度 200-2000 字
- 路径和标题使用中文` },
  { name: '交叉引用与关联', sortOrder: 3, content: `建立知识页面间的关联：
- 同一公司不同时期的数据相互引用
- 母公司与子公司数据交叉引用
- 财务指标与经营数据关联
- 使用 Mermaid 图展示复杂关系` },
  { name: '财务报表深度分析', sortOrder: 4, content: `处理三大财务报表时的深度分析规则：

资产负债表：
- 提取总资产、总负债、所有者权益，计算资产负债率
- 标注流动资产/非流动资产结构比例
- 识别应收账款、应付账款、存货等关键科目

利润表：
- 提取营业收入、营业成本、毛利润、净利润
- 计算毛利率、净利率、费用率
- 当有多期数据时，计算同比增长率并标注趋势（↑↓）

现金流量表：
- 提取经营活动、投资活动、筹资活动现金流净额
- 标注现金及现金等价物净增加额
- 识别异常现金流（如经营活动现金流为负）

所有数据必须使用 Markdown 表格展示，保留原始数值和单位。` },
  { name: '经营数据提取', sortOrder: 5, content: `提取经营数据和关键绩效指标的规则：

核心 KPI 提取：
- 营收类：营业收入、营业成本、毛利润、净利润
- 盈利类：毛利率、净利率、ROE、ROA
- 运营类：应收账款周转率、存货周转率、总资产周转率
- 偯债类：资产负债率、流动比率、速动比率

趋势分析：
- 当存在多期数据时，自动计算同比/环比变化
- 使用 ↑↓→ 符号标注趋势方向
- 异常值用加粗标注（如资产负债率>70%、净利率<0）

数据展示：
- 统一使用万元为单位（金额超过亿元时用亿元）
- 百分比保留两位小数
- 金额使用千分位分隔符，如 1,234.56 万元` },
];


interface WikiExportSkillConfig {
  id: string;
  name: string;
  content: string;
  sortOrder: number;
  isBuiltin: boolean;
  source: string;
  skillType: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_USER_EXPORT_SKILLS = [
  { name: '通用 HTML 报告导出规范', content: `适用于所有知识库回答生成资料文件的基础导出规则：
- 必须输出完整 HTML5 文档，包含 <!DOCTYPE html>、html、head、body。
- 第一行必须输出 [FILE_GENERATING:html]。
- 文件内容必须使用 <!-- FILE_CONTENT_START --> 与 <!-- FILE_CONTENT_END --> 包裹。
- 样式必须内联在 <style> 中，不依赖外部 CSS、JS、字体或图片。
- 页面容器使用白色纸张区域，外层浅灰背景，适合后续转换为 PDF 或 Word。
- 正文优先使用中文字体：微软雅黑、苹方、思源黑体、Arial。
- 所有数据和结论必须来自知识库回答与引用来源，不得编造。` },
  { name: '经营分析报告版式规范', content: `适用于经营分析、收入分析、趋势分析类报告：
- 顶部必须包含报告标题、统计周期、数据来源和生成日期。
- 第一屏建议包含 3-6 个核心指标卡，展示收入、成本、利润、增长率、客流量等关键指标。
- 章节顺序建议为：核心结论 → 指标总览 → 趋势分析 → 结构分析 → 问题风险 → 行动建议。
- 指标卡应有清晰单位，金额使用千分位，百分比保留 1-2 位小数。
- 重点结论使用浅色背景块突出，不使用大面积高饱和渐变。
- 每个分析结论必须尽量绑定具体数字或表格来源。` },
  { name: '财务报表输出规范', content: `适用于利润表、资产负债表、现金流量表、财务对比报告：
- 必须明确报表口径：合并、单体、项目、部门或其他口径。
- 必须保留原始科目名称、期间、金额、单位。
- 资产负债类数据区分资产、负债、权益；利润类数据区分收入、成本、费用、利润。
- 多期对比时必须展示本期、上期、差额、变化率。
- 表格禁止省略关键数字；如知识库中没有数据，应写明“知识库未提供”。
- 风险提示需基于可核对指标，例如负增长、费用率升高、现金流为负等。` },
  { name: '图表与可视化规范', content: `适用于包含趋势、对比、占比、结构分析的可视化报告：
- 如果报告提到趋势、对比、占比、图表，必须生成真实可见图形。
- 优先使用内联 SVG 或纯 HTML/CSS 绘制柱状图、折线图、条形图、饼图、进度条。
- 图表必须包含标题、数值标签、图例或坐标轴说明。
- 图表数据必须来自知识库回答中的真实数据，不允许生成占位图。
- 禁止出现“此处插入图表”“图表占位”“待生成图表”等文本占位。
- 图表颜色保持克制，建议蓝色为主色，绿色表示增长，橙色表示警示，红色表示风险。` },
  { name: '表格与明细数据规范', content: `适用于含有明细表、排行表、汇总表的资料：
- 表格必须保留表头、行列关系、单位和合计行。
- 宽表应使用横向滚动容器或缩小字号，不能破坏列名和数值对应关系。
- 数字列右对齐，文本列左对齐，合计行使用浅色背景和加粗。
- 金额统一使用千分位；百分比统一带 %；日期统一为 YYYY-MM-DD 或中文年月。
- 如回答中有多个表格，应按业务主题分组展示。
- 表格下方可补充 1-3 条对该表的关键解读。` },
  { name: 'PDF 与 Word 转换友好规范', content: `适用于最终保存为 PDF 或 Word 的报告：
- HTML 中必须设置 .page-container，宽度建议 860-960px，内边距 48-72px。
- 避免复杂固定定位、悬浮层、外部脚本和需要用户交互才能看到的内容。
- 标题层级必须清晰，h1/h2/h3 不跳级。
- 表格、图表、指标卡应避免跨页后信息断裂；必要时使用 page-break-inside: avoid。
- 正文行高建议 1.6-1.8，段落间距 8-12px。
- 颜色对比必须清晰，打印后仍能区分重点。` },
  { name: '正式汇报材料样式规范', content: `适用于面向管理层、客户或正式汇报的资料：
- 视觉风格应专业、克制、清晰，不使用花哨装饰。
- 首页区域包含标题、副标题、统计范围、生成日期。
- 每个章节开头给出一句核心结论，再展开数据支撑。
- 重要结论使用“结论卡片”展示，避免长段落堆叠。
- 建议在末尾增加“下一步建议”或“待确认事项”。
- 如果数据不足，应明确列出缺失项，而不是用笼统描述掩盖。` },
];
@Injectable()
export class WikiSkillService implements OnModuleInit {
  private readonly logger = new Logger(WikiSkillService.name);

  constructor(private prisma: PrismaService) {}

  async onModuleInit() {
    await this.seedDefaults('');
  }

  async seedDefaults(projectId: string) {
    const existingPrompts = await this.prisma.wikiPrompt.count({ where: { projectId } });
    if (existingPrompts === 0) {
      await this.prisma.wikiPrompt.createMany({
        data: [
          { projectId, name: '学习提示词 (Ingest)', promptKey: 'ingest', content: DEFAULT_INGEST_PROMPT, isBuiltin: true },
          { projectId, name: '问答提示词 (Query)', promptKey: 'query', content: DEFAULT_QUERY_PROMPT, isBuiltin: true },
        ],
      });
      this.logger.log(`Seeded default wiki prompts for project: ${projectId || '(global)'}`);
    }

    const existingSkills = await this.prisma.wikiSkill.count({
      where: { projectId, NOT: { skillType: 'export' } },
    });
    if (existingSkills === 0) {
      await this.prisma.wikiSkill.createMany({
        data: DEFAULT_SKILLS.map(s => ({ projectId, ...s, isBuiltin: true })),
      });
      this.logger.log(`Seeded default wiki skills for project: ${projectId || '(global)'}`);
    }

  }


  private buildDefaultUserExportSkills(): WikiExportSkillConfig[] {
    const now = new Date().toISOString();
    return DEFAULT_USER_EXPORT_SKILLS.map((skill, index) => ({
      id: randomUUID(),
      name: skill.name,
      content: skill.content,
      sortOrder: 200 + index,
      isBuiltin: false,
      source: 'user',
      skillType: 'export',
      createdAt: now,
      updatedAt: now,
    }));
  }

  private async saveUserExportSkills(userId: string, skills: WikiExportSkillConfig[]) {
    await this.prisma.userMemory.upsert({
      where: { userId_category_key: { userId, category: 'wiki_export', key: 'skills' } },
      create: { userId, category: 'wiki_export', key: 'skills', value: JSON.stringify(skills), source: 'manual' },
      update: { value: JSON.stringify(skills), source: 'manual', updatedAt: new Date() },
    });
  }

  async listUserExportSkills(userId: string): Promise<WikiExportSkillConfig[]> {
    const row = await this.prisma.userMemory.findUnique({
      where: { userId_category_key: { userId, category: 'wiki_export', key: 'skills' } },
    });
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value) as WikiExportSkillConfig[];
        if (Array.isArray(parsed)) return parsed.sort((a, b) => a.sortOrder - b.sortOrder);
      } catch { }
    }
    const defaults = this.buildDefaultUserExportSkills();
    await this.saveUserExportSkills(userId, defaults);
    return defaults;
  }

  async createUserExportSkill(userId: string, data: { name: string; content: string; sortOrder?: number }) {
    const skills = await this.listUserExportSkills(userId);
    const now = new Date().toISOString();
    const skill: WikiExportSkillConfig = {
      id: randomUUID(),
      name: data.name,
      content: data.content,
      sortOrder: data.sortOrder ?? (200 + skills.length),
      isBuiltin: false,
      source: 'user',
      skillType: 'export',
      createdAt: now,
      updatedAt: now,
    };
    await this.saveUserExportSkills(userId, [...skills, skill].sort((a, b) => a.sortOrder - b.sortOrder));
    return skill;
  }

  async updateUserExportSkill(userId: string, id: string, data: { name?: string; content?: string; sortOrder?: number }) {
    const skills = await this.listUserExportSkills(userId);
    let updated: WikiExportSkillConfig | null = null;
    const next = skills.map((skill) => {
      if (skill.id !== id) return skill;
      updated = { ...skill, ...data, updatedAt: new Date().toISOString() };
      return updated;
    });
    if (!updated) return null;
    await this.saveUserExportSkills(userId, next.sort((a, b) => a.sortOrder - b.sortOrder));
    return updated;
  }

  async listEditableFeedbackSkills(projectId: string, userId: string, scope: string) {
    if (scope === 'user') {
      const skills = await this.listUserExportSkills(userId);
      return skills.map(skill => ({
        id: skill.id,
        name: skill.name,
        content: skill.content,
        source: 'user',
        skillType: skill.skillType || 'export',
      }));
    }
    await this.seedProjectExportSkills(projectId);
    return this.prisma.wikiSkill.findMany({
      where: { projectId, NOT: { source: 'agent' } },
      select: { id: true, name: true, content: true, source: true, skillType: true },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async updateEditableFeedbackSkill(projectId: string, userId: string, scope: string, id: string, data: { name?: string; content?: string }) {
    if (scope === 'user') {
      return this.updateUserExportSkill(userId, id, data);
    }
    const existing = await this.prisma.wikiSkill.findFirst({
      where: { id, projectId, NOT: { source: 'agent' } },
    });
    if (!existing) return null;
    return this.prisma.wikiSkill.update({ where: { id }, data });
  }

  async deleteUserExportSkill(userId: string, id: string) {
    const skills = await this.listUserExportSkills(userId);
    const next = skills.filter((skill) => skill.id !== id);
    await this.saveUserExportSkills(userId, next);
    return { deleted: skills.length - next.length };
  }


  private async seedProjectExportSkills(projectId: string) {
    const count = await this.prisma.wikiSkill.count({ where: { projectId, skillType: 'export' } });
    if (count > 0) return;
    await this.prisma.wikiSkill.createMany({
      data: DEFAULT_USER_EXPORT_SKILLS.map((skill, index) => ({
        projectId,
        name: skill.name,
        content: skill.content,
        sortOrder: 200 + index,
        isBuiltin: false,
        source: 'project',
        skillType: 'export',
      })),
    });
  }

  async listProjectExportSkills(projectId: string) {
    await this.seedProjectExportSkills(projectId);
    return this.prisma.wikiSkill.findMany({
      where: { projectId, skillType: 'export' },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async createProjectExportSkill(projectId: string, data: { name: string; content: string; sortOrder?: number }) {
    const count = await this.prisma.wikiSkill.count({ where: { projectId, skillType: 'export' } });
    return this.prisma.wikiSkill.create({
      data: {
        projectId,
        name: data.name,
        content: data.content,
        sortOrder: data.sortOrder ?? (200 + count),
        isBuiltin: false,
        source: 'project',
        skillType: 'export',
      },
    });
  }

  async updateProjectExportSkill(projectId: string, id: string, data: { name?: string; content?: string; sortOrder?: number }) {
    const existing = await this.prisma.wikiSkill.findFirst({ where: { id, projectId, skillType: 'export' } });
    if (!existing) return null;
    return this.prisma.wikiSkill.update({ where: { id }, data });
  }

  async deleteProjectExportSkill(projectId: string, id: string) {
    const existing = await this.prisma.wikiSkill.findFirst({ where: { id, projectId, skillType: 'export' } });
    if (!existing) return { deleted: 0 };
    await this.prisma.wikiSkill.delete({ where: { id } });
    return { deleted: 1 };
  }

  // ===================== Prompts =====================

  async listPrompts(projectId: string) {
    const count = await this.prisma.wikiPrompt.count({ where: { projectId } });
    if (count === 0) await this.seedDefaults(projectId);
    return this.prisma.wikiPrompt.findMany({
      where: { projectId },
      orderBy: { promptKey: 'asc' },
    });
  }

  async getPrompt(projectId: string, promptKey: string): Promise<string | null> {
    const p = await this.prisma.wikiPrompt.findUnique({
      where: { projectId_promptKey: { projectId, promptKey } },
    });
    return p?.content || null;
  }

  async updatePrompt(id: string, data: { name?: string; content?: string }) {
    return this.prisma.wikiPrompt.update({ where: { id }, data });
  }

  // ===================== Skills =====================

  async listSkills(projectId: string) {
    await this.seedDefaults(projectId);
    return this.prisma.wikiSkill.findMany({
      where: { projectId, NOT: { skillType: 'export' } },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async getSkill(id: string) {
    return this.prisma.wikiSkill.findUnique({ where: { id } });
  }

  async createSkill(projectId: string, data: { name: string; content: string; sortOrder?: number; source?: string; skillType?: string }) {
    const sortOrder = data.sortOrder ?? 0;
    return this.prisma.wikiSkill.create({
      data: {
        projectId,
        name: data.name,
        content: data.content,
        sortOrder,
        source: data.source ?? (sortOrder < 4 ? 'builtin' : 'local'),
        skillType: data.skillType ?? (sortOrder >= 10 ? 'query' : 'ingest'),
      },
    });
  }

  async updateSkill(id: string, data: { name?: string; content?: string; sortOrder?: number }) {
    return this.prisma.wikiSkill.update({ where: { id }, data });
  }

  async deleteSkill(id: string) {
    return this.prisma.wikiSkill.delete({ where: { id } });
  }

  // ===================== Agent Skills Sync =====================

  async syncAgentSkills(projectId: string, agentId: string, agentName_: string): Promise<{ synced: number }> {
    let agentName = agentName_;
    const apiUrl = process.env.AGENT_API_URL || '';
    const apiKey = process.env.AGENT_API_KEY || '';
    if (!apiUrl || !apiKey) {
      this.logger.warn('AGENT_API_URL or AGENT_API_KEY not set, skip agent skills sync');
      return { synced: 0 };
    }

    try {
      const resp = await fetch(`${apiUrl}/open/v1/agents/${agentId}/skills`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!resp.ok) {
        this.logger.warn(`Failed to fetch skills for agent ${agentId}: ${resp.status}`);
        return { synced: 0 };
      }

      const json = await resp.json() as any;
      // AI Agent API returns { code, data: { agent_id, agent_name, skills } } (snake_case from Prisma)
      const payload = json.data || json;
      const skills: any[] = payload.skills || [];
      if (payload.agentName || payload.agent_name) agentName = payload.agentName || payload.agent_name;

      // Delete old synced skills for this agent
      await this.prisma.wikiSkill.deleteMany({
        where: { projectId, source: 'agent', agentId: String(agentId) },
      });

      if (skills.length === 0) return { synced: 0 };

      // Insert new skills with high sortOrder (100+ for agent skills)
      await this.prisma.wikiSkill.createMany({
        data: skills.map((s, i) => ({
          projectId,
          name: s.name,
          content: s.content,
          sortOrder: 100 + i,
          isBuiltin: false,
          source: 'agent',
          agentId: String(agentId),
          agentName,
          skillType: 'both' as string,
        })),
      });

      this.logger.log(`Synced ${skills.length} skills from agent ${agentName} (${agentId})`);
      return { synced: skills.length };
    } catch (err: any) {
      this.logger.error(`Agent skills sync error: ${err.message}`);
      return { synced: 0 };
    }
  }

  async listAgentSkills(projectId: string, agentId?: string) {
    const where: any = { projectId, source: 'agent' };
    if (agentId) where.agentId = agentId;
    return this.prisma.wikiSkill.findMany({ where, orderBy: { sortOrder: 'asc' } });
  }

  async listSkillGroups(projectId: string): Promise<{ source: string; agentId: string | null; agentName: string | null; count: number }[]> {
    const skills = await this.listSkills(projectId);
    const groups = new Map<string, { source: string; agentId: string | null; agentName: string | null; count: number }>();

    for (const s of skills) {
      const key = s.source === 'agent' ? `agent:${s.agentId}` : s.source;
      const existing = groups.get(key);
      if (existing) {
        existing.count++;
      } else {
        groups.set(key, { source: s.source, agentId: s.agentId, agentName: s.agentName, count: 1 });
      }
    }

    return Array.from(groups.values());
  }

  // ===================== Smart Skill Selection =====================

  private static readonly SKILL_KEYWORDS: Record<string, string[]> = {
    'finance': ['利润', '净利', '毛利', '营业收入', '营业成本', '资产', '负债', '权益', '现金流', '资产负债率',
      '流动比率', 'ROE', 'ROA', '周转率', '增长率', 'CAGR', '杜邦', '偿债', '盈利', '财务'],
    'legal': ['合同', '法律', '法规', '条款', '违约', '诉讼', '仲裁', '合规', '审查', '知识产权'],
    'hr': ['薪酬', '工资', '考勤', '招聘', '绩效', '社保', '公积金', '人事', '组织架构', '培训'],
  };

  selectRelevantSkills(skills: Array<{ name: string; content: string; agentId: string | null; agentName: string | null; source: string; skillType: string }>,
    question: string, mode: 'ingest' | 'query'): typeof skills {
    // Phase 1: Filter by mode
    let filtered = skills.filter(s =>
      s.skillType === mode || s.skillType === 'both' ||
      (mode === 'ingest' && !s.agentId) || // builtin/local ingest skills always included
      (mode === 'query' && !s.agentId)
    );

    // Phase 2: If total skills <= 15, return all (no need for smart selection)
    if (filtered.length <= 15) return filtered;

    // Phase 3: Score each skill by keyword relevance to the question
    const questionLower = question.toLowerCase();
    const scored = filtered.map(s => {
      let score = 0;
      // Builtin and local skills always get a base score
      if (!s.agentId) score += 10;
      // Check name/content keyword match
      if (questionLower.includes(s.name.toLowerCase())) score += 5;
      const contentWords = s.content.slice(0, 200).toLowerCase();
      for (const word of questionLower.split(/\s+/)) {
        if (word.length >= 2 && contentWords.includes(word)) score += 1;
      }
      // Domain keyword matching
      for (const [, keywords] of Object.entries(WikiSkillService.SKILL_KEYWORDS)) {
        for (const kw of keywords) {
          if (questionLower.includes(kw) && (s.name.includes(kw) || s.content.includes(kw))) {
            score += 3;
          }
        }
      }
      return { skill: s, score };
    });

    // Phase 4: Take top 15 by score
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 15).map(s => s.skill);
  }

  // ===================== Build combined ingest prompt =====================

  async getIngestPrompt(projectId: string, agentId?: string): Promise<string> {
    const basePrompt = await this.getPrompt(projectId, 'ingest');
    const allSkills = await this.listSkills(projectId);
    // Ingest uses builtin/local skills (sortOrder < 10) + selected agent skills
    let ingestSkills = allSkills.filter(s => s.sortOrder < 10 || (s.source === 'agent' && s.agentId === agentId));
    // If agentId not specified, only use local ingest skills
    if (!agentId) {
      ingestSkills = allSkills.filter(s => s.sortOrder < 10);
    }

    if (ingestSkills.length === 0) return basePrompt || DEFAULT_INGEST_PROMPT;

    const skillBlock = ingestSkills.map((s, i) => {
      const prefix = s.source === 'agent' ? `[${s.agentName || '智能体'}] ` : '';
      return `### Skill ${i + 1}: ${prefix}${s.name}\n${s.content}`;
    }).join('\n\n');
    return `${basePrompt || DEFAULT_INGEST_PROMPT}\n\n---\n\n以下是知识库学习技能规则，请在生成知识页面时严格遵守：\n\n${skillBlock}`;
  }

  async getQueryPrompt(projectId: string, question?: string): Promise<string> {
    const basePrompt = (await this.getPrompt(projectId, 'query')) || DEFAULT_QUERY_PROMPT;
    const allSkills = await this.listSkills(projectId);
    // Get query-eligible skills: local query skills (sortOrder >= 10) + all agent skills
    const queryEligible = allSkills.filter(s => s.sortOrder >= 10 || s.source === 'agent');

    if (queryEligible.length === 0) return basePrompt;

    // Smart selection: if question provided and skills > 15, select by relevance
    const selected = question
      ? this.selectRelevantSkills(queryEligible, question, 'query')
      : queryEligible;

    if (selected.length === 0) return basePrompt;

    const skillBlock = selected.map((s, i) => {
      const prefix = s.source === 'agent' ? `[${s.agentName || '智能体'}] ` : '';
      return `### 查询规则 ${i + 1}: ${prefix}${s.name}\n${s.content}`;
    }).join('\n\n');
    return `${basePrompt}\n\n---\n\n以下是知识库查询技能规则，请在回答问题时严格遵守：\n\n${skillBlock}`;
  }
}

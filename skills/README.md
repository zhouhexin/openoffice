# OpenOffice AI Skills

AI 办公文档处理技能目录。融合了 Claude Code 开源 Skills 的完整文档处理能力，涵盖 PDF / Word / Excel / PPT 的读取、创建、编辑、分析全链路。

## 技能全览

| Skill | 目录 | 核心能力 | 文件类型 |
|-------|------|---------|---------|
| **PDF 处理** | `pdf-processing/` | 文本/表格提取、OCR、合并拆分、表单填写、加密 | .pdf |
| **Word 编辑** | `document-editing/` | 创建(docx-js)、XML编辑、修订跟踪、批注 | .docx .doc |
| **Excel 编辑** | `spreadsheet-editing/` | pandas分析、公式计算、金融模型、格式化 | .xlsx .xls .csv |
| **PPT 编辑** | `presentation-editing/` | 创建(pptxgenjs)、模板编辑、设计规范、QA | .pptx .ppt |
| **文件分析** | `file-analysis/` | 跨格式内容提取、结构分析、数据清洗 | 全格式 |
| **协作编写** | `doc-coauthoring/` | 三阶段AI协作文档编写工作流 | .docx .md |
| **底层工具** | `office-toolkit/` | LibreOffice封装、OOXML解压/打包/验证 | 全格式 |

## 目录结构

```
skills/
├── README.md                      # 本文件
├── office-toolkit/                # 底层工具链（被其他Skill共同依赖）
│   ├── SKILL.md
│   └── scripts/office/
│       ├── soffice.py             # LibreOffice 无头模式封装
│       ├── pack.py                # OOXML 打包
│       ├── unpack.py              # OOXML 解压
│       ├── validate.py            # OOXML 验证
│       └── helpers/               # 辅助工具（合并runs、简化redlines）
├── pdf-processing/                # PDF 全能处理
│   ├── SKILL.md                   # 主技能文档
│   ├── reference.md               # 高级参考（pypdfium2、JS库、CLI工具）
│   ├── forms.md                   # PDF 表单填写详细流程
│   └── scripts/
│       ├── convert_pdf_to_images.py
│       ├── check_fillable_fields.py
│       ├── extract_form_structure.py
│       ├── extract_form_field_info.py
│       ├── fill_fillable_fields.py
│       ├── fill_pdf_form_with_annotations.py
│       ├── check_bounding_boxes.py
│       └── create_validation_image.py
├── document-editing/              # Word 文档全能编辑
│   ├── SKILL.md
│   └── scripts/
│       ├── accept_changes.py      # 接受所有修订
│       └── comment.py             # 添加/回复批注
├── spreadsheet-editing/           # Excel 全能编辑
│   ├── SKILL.md
│   └── scripts/
│       └── recalc.py              # 公式重算 + 错误检查
├── presentation-editing/          # PPT 全能编辑
│   └── SKILL.md
├── file-analysis/                 # 通用文件分析
│   └── SKILL.md
├── doc-coauthoring/               # AI 协作编写
│   └── SKILL.md
└── custom/                        # 用户自定义 Skill
    └── .gitkeep
```

## Skill 文件格式

每个 `SKILL.md` 使用 YAML frontmatter + Markdown：

```markdown
---
name: skill-name
description: 一句话描述（触发判断依据）
file_types: [docx, xlsx, pptx]
triggers: [关键词1, 关键词2]
---

# Skill 名称
## 内容...
```

**三级加载：**
1. **Metadata**（name + description）— 始终在上下文中
2. **SKILL.md body** — 触发时加载（<500行）
3. **reference.md / scripts/** — 按需加载（无限制）

## 调用机制

1. 用户打开文件 → 系统识别文件类型
2. 用户在 AI 对话框输入编辑指令
3. 系统根据文件类型 + 关键词自动加载对应 Skill
4. AI 结合 Skill 规则生成结构化编辑命令
5. 系统执行编辑并刷新编辑器

**跨 Skill 调用：** 一次操作可能触发多个 Skill。例如"分析 PDF 中的财务表格并导出 Excel"会依次调用 pdf-processing → file-analysis → spreadsheet-editing。

## 依赖关系

```
office-toolkit（底层）
  ├── document-editing    ←→  file-analysis（分析Word）
  ├── spreadsheet-editing ←→  file-analysis（分析Excel）
  ├── presentation-editing←→  file-analysis（分析PPT）
  └── pdf-processing      ←→  file-analysis（分析PDF）
                               doc-coauthoring（协作编写产出Word/Markdown）
```

## 与插件的关系

- **插件**（knowledge-work-plugins/）：提供领域知识（法务、财务、数据分析等）
- **Skill**（skills/）：提供文件编辑能力（Word修改、Excel操作、PPT调整等）
- 两者可组合：如"财务插件 + Excel编辑Skill"= AI 分析财务数据并直接修改表格

## 全局依赖安装

```bash
# Python 库
pip install pypdf pdfplumber pypdfium2 reportlab pytesseract pdf2image openpyxl pandas

# Node.js 库
npm install -g docx pptxgenjs

# 系统工具
brew install libreoffice poppler tesseract tesseract-lang qpdf pandoc  # macOS
apt-get install libreoffice poppler-utils tesseract-ocr tesseract-ocr-chi-sim qpdf pandoc  # Linux
```

## 致谢

核心文档处理能力源自 [Anthropic Claude Code Skills](https://github.com/anthropics/anthropic-cookbook/tree/main/skills)（Apache 2.0 / Source-available），针对 OpenOffice 场景进行了本地化适配和增强。

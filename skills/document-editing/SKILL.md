---
name: document-editing
description: Word 文档全能编辑技能 — 读取/创建/编辑 .docx 文件，支持文本替换、格式调整、表格操作、图片插入、目录生成、修订跟踪、批注管理。当用户提及 Word 文档、.docx 文件，或要求创建/修改/分析文档内容时使用此技能。
file_types: [docx, doc]
triggers: [修改文档, 改错别字, 替换文字, 调整格式, 修改排版, word编辑, 创建文档, 新建word, 导出word, 修订, 批注, 目录, 页眉页脚]
---

# Word 文档全能编辑

## 快速参考

| 任务 | 方式 |
|------|------|
| 读取/分析内容 | `pandoc` 或解压查看原始 XML |
| 创建新文档 | `docx-js`（Node.js） |
| 编辑现有文档 | 解压 → 编辑 XML → 打包 |
| 旧格式转换 | `.doc` → `.docx` 通过 LibreOffice |

### 旧格式转换
```bash
python ../office-toolkit/scripts/office/soffice.py --headless --convert-to docx document.doc
```

### 读取内容
```bash
# 文本提取（含修订追踪）
pandoc --track-changes=all document.docx -o output.md

# 原始 XML 访问
python ../office-toolkit/scripts/office/unpack.py document.docx unpacked/
```

### 转为图片
```bash
python ../office-toolkit/scripts/office/soffice.py --headless --convert-to pdf document.docx
pdftoppm -jpeg -r 150 document.pdf page
```

### 接受所有修订
```bash
python scripts/accept_changes.py input.docx output.docx
```

---

## AI 编辑指令格式

AI 输出以下 JSON 格式的编辑命令：

```json
{
  "operations": [
    { "action": "replace_text", "find": "要查找的文本", "replace": "替换为的文本" },
    { "action": "replace_all", "find": "2024", "replace": "2025" }
  ]
}
```

### 支持的 action

| action | 参数 | 说明 |
|--------|------|------|
| `replace_text` | find, replace | 查找并替换第一个匹配 |
| `replace_all` | find, replace | 全文替换所有匹配 |

---

## 创建新文档（docx-js）

安装: `npm install -g docx`

### 基础模板
```javascript
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun,
        Header, Footer, AlignmentType, HeadingLevel, BorderStyle, WidthType,
        ShadingType, PageNumber, PageBreak, TableOfContents, LevelFormat } = require('docx');
const fs = require('fs');

const doc = new Document({
  styles: {
    default: { document: { run: { font: "Arial", size: 24 } } },  // 12pt
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { size: 32, bold: true, font: "Arial" },
        paragraph: { spacing: { before: 240, after: 240 }, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true,
        run: { size: 28, bold: true, font: "Arial" },
        paragraph: { spacing: { before: 180, after: 180 }, outlineLevel: 1 } },
    ]
  },
  sections: [{
    properties: {
      page: {
        size: { width: 12240, height: 15840 },  // US Letter (DXA)
        margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 }  // 1英寸
      }
    },
    headers: {
      default: new Header({ children: [new Paragraph({ children: [new TextRun("页眉")] })] })
    },
    footers: {
      default: new Footer({ children: [new Paragraph({
        children: [new TextRun("第 "), new TextRun({ children: [PageNumber.CURRENT] }), new TextRun(" 页")]
      })] })
    },
    children: [
      new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("标题")] }),
      new Paragraph({ children: [new TextRun("正文内容")] }),
    ]
  }]
});

Packer.toBuffer(doc).then(buffer => fs.writeFileSync("output.docx", buffer));
```

### 页面尺寸（DXA 单位，1440 DXA = 1 英寸）

| 纸张 | 宽度 | 高度 | 内容宽度（1英寸边距） |
|------|------|------|---------------------|
| US Letter | 12,240 | 15,840 | 9,360 |
| A4（默认） | 11,906 | 16,838 | 9,026 |

### 表格
```javascript
const border = { style: BorderStyle.SINGLE, size: 1, color: "CCCCCC" };
const borders = { top: border, bottom: border, left: border, right: border };

new Table({
  width: { size: 9360, type: WidthType.DXA },
  columnWidths: [4680, 4680],
  rows: [
    new TableRow({
      children: [
        new TableCell({
          borders,
          width: { size: 4680, type: WidthType.DXA },
          shading: { fill: "D5E8F0", type: ShadingType.CLEAR },
          margins: { top: 80, bottom: 80, left: 120, right: 120 },
          children: [new Paragraph({ children: [new TextRun("单元格")] })]
        })
      ]
    })
  ]
})
```

**关键规则：**
- 始终使用 `WidthType.DXA`（`PERCENTAGE` 在 Google Docs 中失效）
- 表格 width = columnWidths 之和
- 每个 cell 的 width 必须与对应 columnWidth 匹配
- 使用 `ShadingType.CLEAR`（不要用 SOLID）

### 列表（禁止使用 Unicode 符号）
```javascript
// ❌ 错误 — 永远不要手动插入符号
new Paragraph({ children: [new TextRun("• Item")] })

// ✅ 正确 — 使用 numbering 配置
numbering: {
  config: [
    { reference: "bullets",
      levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] },
  ]
}
```

### 图片
```javascript
new Paragraph({
  children: [new ImageRun({
    type: "png",  // 必须指定: png, jpg, jpeg, gif, bmp, svg
    data: fs.readFileSync("image.png"),
    transformation: { width: 200, height: 150 },
    altText: { title: "标题", description: "描述", name: "名称" }
  })]
})
```

---

## 编辑现有文档（XML 方式）

### 步骤 1：解压
```bash
python ../office-toolkit/scripts/office/unpack.py document.docx unpacked/
```

### 步骤 2：编辑 XML

编辑 `unpacked/word/` 下的文件。使用直接字符串替换（Edit 工具），不要写 Python 脚本。

**智能引号（专业排版）：**
| 实体 | 字符 |
|------|------|
| `&#x2018;` | '（左单引号）|
| `&#x2019;` | '（右单引号/撇号）|
| `&#x201C;` | "（左双引号）|
| `&#x201D;` | "（右双引号）|

**添加批注：**
```bash
python scripts/comment.py unpacked/ 0 "批注内容"
python scripts/comment.py unpacked/ 1 "回复内容" --parent 0  # 回复批注0
```

### 步骤 3：打包
```bash
python ../office-toolkit/scripts/office/pack.py unpacked/ output.docx --original document.docx
```

---

## XML 参考

### 修订跟踪

**插入文字：**
```xml
<w:ins w:id="1" w:author="AI" w:date="2025-01-01T00:00:00Z">
  <w:r><w:t>插入的文字</w:t></w:r>
</w:ins>
```

**删除文字：**
```xml
<w:del w:id="2" w:author="AI" w:date="2025-01-01T00:00:00Z">
  <w:r><w:delText>删除的文字</w:delText></w:r>
</w:del>
```

**替换文字（删除+插入）：**
```xml
<w:del w:id="1" w:author="AI" w:date="...">
  <w:r><w:delText>旧文字</w:delText></w:r>
</w:del>
<w:ins w:id="2" w:author="AI" w:date="...">
  <w:r><w:t>新文字</w:t></w:r>
</w:ins>
```

### 批注
```xml
<w:commentRangeStart w:id="0"/>
<w:r><w:t>被批注的文字</w:t></w:r>
<w:commentRangeEnd w:id="0"/>
<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="0"/></w:r>
```

---

## docx-js 关键规则

- **显式设置页面尺寸** — 默认 A4，中国场景通常用 A4 即可
- **永远不用 `\n`** — 用单独的 Paragraph 元素
- **永远不用 unicode 项目符号** — 用 `LevelFormat.BULLET`
- **PageBreak 必须在 Paragraph 内**
- **ImageRun 必须指定 `type`**
- **表格必须双重宽度** — columnWidths + cell width 都要设置
- **不要用表格做分割线** — 用 Paragraph 的 border

## 依赖

- **pandoc**: 文本提取
- **docx**: `npm install -g docx`（创建新文档）
- **LibreOffice**: PDF/格式转换（见 office-toolkit）
- **Poppler**: `pdftoppm`（PDF转图片）

---
name: file-analysis
description: 通用文件分析技能 — 跨格式内容提取、结构分析、问题发现、数据清洗。支持 PDF/Word/Excel/PPT/CSV/JSON/TXT 的统一分析能力。当用户要求分析、总结、提取文件内容时使用此技能。
file_types: [docx, xlsx, pptx, pdf, txt, csv, json, doc, xls, ppt, tsv]
triggers: [分析文件, 总结内容, 文件摘要, 检查问题, 提取信息, 内容提取, 数据清洗, 文件对比]
---

# 通用文件分析

## 能力

- **内容摘要**: 提取文件核心内容并生成摘要
- **结构分析**: 分析文件的组织结构
- **问题发现**: 识别错别字、格式问题、数据异常
- **信息提取**: 从文件中提取关键信息
- **跨格式提取**: 统一处理 PDF/Word/Excel/PPT 中的文本和表格

## 按格式的最佳提取方式

| 格式 | 文本提取 | 表格提取 | 依赖的 Skill |
|------|---------|---------|-------------|
| **PDF** | `pdfplumber` / `pypdfium2` | `pdfplumber.extract_tables()` | pdf-processing |
| **Word** | `pandoc` / 解压 XML | 解析 `<w:tbl>` 节点 | document-editing |
| **Excel** | `pandas.read_excel()` | 直接就是表格 | spreadsheet-editing |
| **PPT** | `markitdown` | 解析 slide XML | presentation-editing |
| **CSV/TSV** | `pandas.read_csv()` | 直接就是表格 | - |
| **扫描件** | OCR（pytesseract） | OCR 后结构化 | pdf-processing |

### 快速提取命令

```bash
# PDF 文本
python -c "import pdfplumber; pdf=pdfplumber.open('doc.pdf'); [print(p.extract_text()) for p in pdf.pages]"

# Word 文本
pandoc document.docx -o output.md

# PPT 文本
python -m markitdown presentation.pptx

# Excel 全部Sheet
python -c "import pandas as pd; [print(f'=={k}==\n{v}') for k,v in pd.read_excel('file.xlsx',sheet_name=None).items()]"
```

## 分析输出格式

分析结果以 Markdown 格式输出，包含：
1. 文件概览（类型、大小、结构）
2. 核心内容摘要
3. 发现的问题（如有）
4. 建议的操作（如有编辑建议，附带 file-edit 命令）

## 数值密集型文件处理规则（强约束）

处理财务报表、经营数据、统计表等数值密集型 xls/xlsx/csv 时必须遵守：

1. **独立读取**：每份文件**必须独立打开、独立读取数据**，禁止以任何其他文件的内容填充本份页面。
2. **口径标注**：财务报表必须明确标注"单体"或"合并"口径，且 source_file、标题、正文三处一致。
3. **保留原始数字**：每个实体页面至少保留 5 个完整精度的原始数字，并标注所在 Sheet 名和行名（如 `M2102 1.1 利润表 / 营业总收入 = 47,520,803.36`）。
4. **批量处理禁令**：即使多个文件结构相同（如月度报表），**禁止一次性生成模板再批量改日期**。正确做法是逐份读取→逐份输出。
5. **"数据待核实"兜底**：若某份文件因任何原因无法读取具体数字，必须在该文件对应的 wiki 页面写"数据待核实"，不得编造数字填充。
6. **聚合入口**：同一期间的多张表（如 2025-06 的利润/资产/现金流）应置于同一子目录下并生成 index.md 作为聚合入口。

## PDF 特有分析能力

### 表格提取 → DataFrame
```python
import pdfplumber, pandas as pd

with pdfplumber.open("report.pdf") as pdf:
    all_tables = []
    for page in pdf.pages:
        for table in page.extract_tables():
            if table and len(table) > 1:
                df = pd.DataFrame(table[1:], columns=table[0])
                all_tables.append(df)
    if all_tables:
        combined = pd.concat(all_tables, ignore_index=True)
```

### 扫描件 OCR 分析
```python
import pytesseract
from pdf2image import convert_from_path

images = convert_from_path('scanned.pdf')
for i, img in enumerate(images):
    text = pytesseract.image_to_string(img, lang='chi_sim+eng')
    print(f"第{i+1}页: {text[:200]}...")
```

### 元数据提取
```python
from pypdf import PdfReader

reader = PdfReader("document.pdf")
meta = reader.metadata
print(f"标题: {meta.title}, 作者: {meta.author}, 页数: {len(reader.pages)}")
```

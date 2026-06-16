---
name: pdf-processing
description: PDF 全能处理技能 — 文本提取、表格提取、扫描件OCR、合并拆分、加密解密、表单填写、图片提取、水印添加。当用户提及 .pdf 文件或要求生成/处理 PDF 时使用此技能。
file_types: [pdf]
triggers: [PDF, pdf, 提取文本, 提取表格, OCR, 扫描件, 合并PDF, 拆分PDF, PDF表单, 填写表单, 加密PDF, 解密PDF, 提取图片, 水印, 转PDF]
---

# PDF 全能处理

## 概述

本技能覆盖 PDF 处理的所有场景。对于高级特性、JavaScript 库、表单填写详细流程，参见 `reference.md` 和 `forms.md`。

## 快速开始

```python
from pypdf import PdfReader, PdfWriter

# 读取 PDF
reader = PdfReader("document.pdf")
print(f"页数: {len(reader.pages)}")

# 提取文本
text = ""
for page in reader.pages:
    text += page.extract_text()
```

## Python 库速查

| 任务 | 推荐工具 | 用法 |
|------|---------|------|
| 合并/拆分/加密 | pypdf | `writer.add_page(page)` |
| 文本提取（带布局） | pdfplumber | `page.extract_text()` |
| 表格提取 | pdfplumber | `page.extract_tables()` |
| 创建 PDF | reportlab | Canvas 或 Platypus |
| 高性能渲染 | pypdfium2 | Chromium PDFium 绑定 |
| 扫描件 OCR | pytesseract + pdf2image | 先转图再 OCR |
| PDF 表单填写 | pypdf 或 pdf-lib | 见 forms.md |
| 命令行合并 | qpdf | `qpdf --empty --pages ...` |

---

## 文本提取

### pdfplumber — 带布局的文本提取
```python
import pdfplumber

with pdfplumber.open("document.pdf") as pdf:
    for page in pdf.pages:
        text = page.extract_text()
        print(text)
```

### pdfplumber — 精确坐标提取
```python
with pdfplumber.open("document.pdf") as pdf:
    page = pdf.pages[0]
    
    # 每个字符的坐标
    for char in page.chars[:10]:
        print(f"字符: '{char['text']}' 坐标: x:{char['x0']:.1f} y:{char['y0']:.1f}")
    
    # 指定区域提取
    bbox_text = page.within_bbox((100, 100, 400, 200)).extract_text()
```

### pypdfium2 — 高性能文本提取
```python
import pypdfium2 as pdfium

pdf = pdfium.PdfDocument("document.pdf")
for i, page in enumerate(pdf):
    text = page.get_text()
    print(f"第{i+1}页文本长度: {len(text)} 字符")
```

---

## 表格提取

### 基础表格提取
```python
with pdfplumber.open("document.pdf") as pdf:
    for i, page in enumerate(pdf.pages):
        tables = page.extract_tables()
        for j, table in enumerate(tables):
            print(f"第{i+1}页 表格{j+1}:")
            for row in table:
                print(row)
```

### 高级表格提取（→ DataFrame → Excel）
```python
import pandas as pd
import pdfplumber

with pdfplumber.open("document.pdf") as pdf:
    all_tables = []
    for page in pdf.pages:
        tables = page.extract_tables()
        for table in tables:
            if table:
                df = pd.DataFrame(table[1:], columns=table[0])
                all_tables.append(df)

if all_tables:
    combined_df = pd.concat(all_tables, ignore_index=True)
    combined_df.to_excel("extracted_tables.xlsx", index=False)
```

### 复杂表格（自定义提取参数）
```python
with pdfplumber.open("complex_table.pdf") as pdf:
    page = pdf.pages[0]
    table_settings = {
        "vertical_strategy": "lines",
        "horizontal_strategy": "lines",
        "snap_tolerance": 3,
        "intersection_tolerance": 15
    }
    tables = page.extract_tables(table_settings)
    
    # 可视化调试
    img = page.to_image(resolution=150)
    img.save("debug_layout.png")
```

---

## 扫描件 OCR

### 本地 OCR（pytesseract）
```python
import pytesseract
from pdf2image import convert_from_path

images = convert_from_path('scanned.pdf')
text = ""
for i, image in enumerate(images):
    text += f"第{i+1}页:\n"
    text += pytesseract.image_to_string(image, lang='chi_sim+eng')
    text += "\n\n"
print(text)
```

### PDF → 图片（用于 OCR 或预览）

使用本技能的脚本：
```bash
python scripts/convert_pdf_to_images.py input.pdf output_dir/
```
或使用 pypdfium2：
```python
import pypdfium2 as pdfium

pdf = pdfium.PdfDocument("document.pdf")
for i, page in enumerate(pdf):
    bitmap = page.render(scale=2.0)
    img = bitmap.to_pil()
    img.save(f"page_{i+1}.png", "PNG")
```

---

## 合并与拆分

### 合并多个 PDF
```python
from pypdf import PdfWriter, PdfReader

writer = PdfWriter()
for pdf_file in ["doc1.pdf", "doc2.pdf", "doc3.pdf"]:
    reader = PdfReader(pdf_file)
    for page in reader.pages:
        writer.add_page(page)

with open("merged.pdf", "wb") as output:
    writer.write(output)
```

### 拆分 PDF（每页一个文件）
```python
reader = PdfReader("input.pdf")
for i, page in enumerate(reader.pages):
    writer = PdfWriter()
    writer.add_page(page)
    with open(f"page_{i+1}.pdf", "wb") as output:
        writer.write(output)
```

---

## 加密与解密

### 加密
```python
reader = PdfReader("input.pdf")
writer = PdfWriter()
for page in reader.pages:
    writer.add_page(page)
writer.encrypt("用户密码", "管理员密码")
with open("encrypted.pdf", "wb") as output:
    writer.write(output)
```

### 解密
```python
reader = PdfReader("encrypted.pdf")
if reader.is_encrypted:
    reader.decrypt("密码")
text = reader.pages[0].extract_text()
```

---

## 水印与旋转

### 添加水印
```python
watermark = PdfReader("watermark.pdf").pages[0]
reader = PdfReader("document.pdf")
writer = PdfWriter()
for page in reader.pages:
    page.merge_page(watermark)
    writer.add_page(page)
with open("watermarked.pdf", "wb") as output:
    writer.write(output)
```

### 旋转页面
```python
reader = PdfReader("input.pdf")
writer = PdfWriter()
page = reader.pages[0]
page.rotate(90)  # 顺时针旋转90度
writer.add_page(page)
with open("rotated.pdf", "wb") as output:
    writer.write(output)
```

---

## 提取图片

```bash
# 使用 pdfimages（poppler-utils，最快）
pdfimages -j input.pdf output_prefix
# 输出: output_prefix-000.jpg, output_prefix-001.jpg, ...

# 列出图片信息（不提取）
pdfimages -list document.pdf
```

---

## 命令行工具

### pdftotext（poppler-utils）
```bash
pdftotext input.pdf output.txt                # 提取文本
pdftotext -layout input.pdf output.txt        # 保留布局
pdftotext -f 1 -l 5 input.pdf output.txt     # 提取1-5页
pdftotext -bbox-layout document.pdf output.xml # 带坐标的XML
```

### qpdf
```bash
qpdf --empty --pages file1.pdf file2.pdf -- merged.pdf          # 合并
qpdf input.pdf --pages . 1-5 -- pages1-5.pdf                    # 提取页面
qpdf --linearize input.pdf optimized.pdf                         # 优化（Web流式）
qpdf --password=pass --decrypt encrypted.pdf decrypted.pdf       # 解密
qpdf --check input.pdf                                           # 检查完整性
```

---

## PDF 表单处理

### 检查是否有可填写字段
```bash
python scripts/check_fillable_fields.py document.pdf
```

### 提取表单结构（不可填写的表单）
```bash
python scripts/extract_form_structure.py input.pdf form_structure.json
```
输出包含：文本标签坐标、水平线（行边界）、复选框位置、行高计算。

### 提取可填写字段信息
```bash
python scripts/extract_form_field_info.py input.pdf field_info.json
```

### 填写表单
```bash
# 可填写表单
python scripts/fill_fillable_fields.py input.pdf field_values.json output.pdf

# 不可填写表单（通过注释添加文字）
python scripts/fill_pdf_form_with_annotations.py input.pdf fields.json output.pdf
```

### 验证填写坐标
```bash
python scripts/check_bounding_boxes.py fields.json
```

---

## 大文件性能优化

1. **分块处理** — 避免一次加载全部页面到内存
2. **pdftotext** — 纯文本提取最快的方式
3. **pdfplumber** — 结构化数据和表格的最佳选择
4. **pdfimages** — 提取图片比逐页渲染快得多
5. **pypdfium2** — 渲染性能优于 pdf2image

```python
def process_large_pdf(pdf_path, chunk_size=10):
    reader = PdfReader(pdf_path)
    total_pages = len(reader.pages)
    for start in range(0, total_pages, chunk_size):
        end = min(start + chunk_size, total_pages)
        writer = PdfWriter()
        for i in range(start, end):
            writer.add_page(reader.pages[i])
        with open(f"chunk_{start//chunk_size}.pdf", "wb") as output:
            writer.write(output)
```

---

## 依赖安装

```bash
pip install pypdf pdfplumber pypdfium2 reportlab pytesseract pdf2image pandas

# 系统依赖
brew install poppler tesseract tesseract-lang qpdf  # macOS
apt-get install poppler-utils tesseract-ocr tesseract-ocr-chi-sim qpdf  # Linux
```

## 库许可证

| 库 | 许可证 |
|----|--------|
| pypdf | BSD |
| pdfplumber | MIT |
| pypdfium2 | Apache/BSD |
| reportlab | BSD |
| poppler-utils | GPL-2 |
| qpdf | Apache |
| pdf-lib (JS) | MIT |
| pdfjs-dist (JS) | Apache |

---
name: office-toolkit
description: Office 文件底层处理工具链 — LibreOffice 无头模式封装、OOXML 解压/打包/验证。被 document-editing、spreadsheet-editing、presentation-editing 共同依赖。
file_types: [docx, xlsx, pptx, doc, xls, ppt, pdf]
triggers: [转换格式, 转PDF, 转图片, 解压文档, 打包文档, 验证文档, libreoffice]
---

# Office 底层工具链

本 Skill 提供被其他文档 Skill 共同依赖的底层能力。正常情况下不直接触发，而是由 document-editing / spreadsheet-editing / presentation-editing 间接调用。

## 脚本清单

| 脚本 | 功能 | 依赖 |
|------|------|------|
| `scripts/office/soffice.py` | LibreOffice 无头模式封装（兼容沙箱） | LibreOffice |
| `scripts/office/unpack.py` | 解压 .docx/.xlsx/.pptx 为 XML 目录 | Python 标准库 |
| `scripts/office/pack.py` | 将 XML 目录重新打包为 Office 文件 | Python 标准库 |
| `scripts/office/validate.py` | 验证 Office 文件 XML 结构完整性 | Python 标准库 |

## LibreOffice 封装（soffice.py）

自动处理 LibreOffice 在沙箱环境中的 Unix socket 限制，支持所有 `--headless` 操作。

### 格式转换
```bash
# 任意 Office 文件 → PDF
python scripts/office/soffice.py --headless --convert-to pdf document.docx

# .doc → .docx（旧格式转换）
python scripts/office/soffice.py --headless --convert-to docx legacy.doc

# Office → 图片（先转 PDF 再用 pdftoppm）
python scripts/office/soffice.py --headless --convert-to pdf presentation.pptx
pdftoppm -jpeg -r 150 presentation.pdf slide
```

## 解压与打包

### 解压 OOXML
```bash
# 解压并美化 XML，合并相邻 runs
python scripts/office/unpack.py document.docx unpacked/

# 不合并 runs
python scripts/office/unpack.py document.docx unpacked/ --merge-runs false
```

### 打包 OOXML
```bash
# 打包并自动修复 + 验证
python scripts/office/pack.py unpacked/ output.docx --original document.docx

# 跳过验证
python scripts/office/pack.py unpacked/ output.docx --validate false
```

**自动修复能力：**
- `durableId` >= 0x7FFFFFFF → 重新生成合法 ID
- 缺失 `xml:space="preserve"` → 自动补全

**无法修复的问题：**
- 格式错误的 XML、非法元素嵌套、缺失关系、Schema 违反

### 验证
```bash
python scripts/office/validate.py document.docx
```

## 在 NestJS 后端集成示例

```typescript
import { execSync } from 'child_process';
import * as path from 'path';

const SCRIPTS = path.join(__dirname, '../../skills/office-toolkit/scripts/office');

// 转换 .doc → .docx
function convertDocToDocx(inputPath: string): string {
  execSync(`python3 ${SCRIPTS}/soffice.py --headless --convert-to docx "${inputPath}"`);
  return inputPath.replace(/\.doc$/, '.docx');
}

// 转换任意 Office 文件 → PDF
function convertToPdf(inputPath: string): string {
  execSync(`python3 ${SCRIPTS}/soffice.py --headless --convert-to pdf "${inputPath}"`);
  return inputPath.replace(/\.\w+$/, '.pdf');
}
```

## 依赖安装

```bash
# macOS
brew install --cask libreoffice
brew install poppler  # pdftoppm

# Linux
apt-get install libreoffice poppler-utils
```

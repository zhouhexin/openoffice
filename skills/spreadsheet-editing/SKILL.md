---
name: spreadsheet-editing
description: Excel 全能编辑技能 — 创建/读取/编辑 .xlsx 文件，支持数据分析、公式计算、格式化、图表、金融模型。当用户提及 Excel、表格、.xlsx、.csv 文件，或要求分析/修改/创建表格数据时使用此技能。
file_types: [xlsx, xls, xlsm, csv, tsv]
triggers: [修改表格, 改数据, 修改单元格, 添加公式, 生成图表, 新建sheet, excel编辑, 分析表, 数据分析, 财务模型, 导出excel, 透视表]
---

# Excel 全能编辑

## 核心原则：使用公式而非硬编码

**始终使用 Excel 公式，不要在 Python 中计算后硬编码结果。** 这确保表格保持动态可更新。

```python
# ❌ 错误 — 硬编码计算值
total = df['Sales'].sum()
sheet['B10'] = total  # 硬编码 5000

# ✅ 正确 — 让 Excel 自己计算
sheet['B10'] = '=SUM(B2:B9)'
```

## AI 编辑指令格式

```json
{
  "operations": [
    { "action": "set_cell", "sheet": "Sheet1", "cell": "B5", "value": "1200" },
    { "action": "set_formula", "sheet": "Sheet1", "cell": "B10", "formula": "=SUM(B2:B9)" },
    { "action": "set_range", "sheet": "Sheet1", "start": "A1",
      "data": [["姓名","分数"],["张三","95"],["李四","88"]] },
    { "action": "add_sheet", "sheetName": "分析结果",
      "data": [["指标","值"],["总计","=SUM(Sheet1!B2:B4)"]] }
  ]
}
```

### 支持的 action

| action | 参数 | 说明 |
|--------|------|------|
| `set_cell` | sheet, cell, value | 设置单个单元格 |
| `set_range` | sheet, start, data | 从起始位置写入二维数组 |
| `add_sheet` | sheetName, data | 新建工作表并填充数据 |
| `set_formula` | sheet, cell, formula | 在单元格中设置公式 |

---

## 读取与分析数据（pandas）

```python
import pandas as pd

df = pd.read_excel('file.xlsx')                           # 默认第一个Sheet
all_sheets = pd.read_excel('file.xlsx', sheet_name=None)  # 所有Sheet为dict

df.head()       # 预览
df.info()       # 列信息
df.describe()   # 统计摘要

df.to_excel('output.xlsx', index=False)  # 写出
```

**大文件技巧：**
```python
pd.read_excel('file.xlsx', usecols=['A', 'C', 'E'])       # 只读特定列
pd.read_excel('file.xlsx', dtype={'id': str})              # 指定类型
pd.read_excel('file.xlsx', parse_dates=['date_column'])    # 日期解析
```

---

## 创建新 Excel 文件（openpyxl）

```python
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment

wb = Workbook()
sheet = wb.active

# 添加数据
sheet['A1'] = '项目'
sheet['B1'] = '金额'
sheet.append(['产品A', 5000])
sheet.append(['产品B', 8000])

# 添加公式
sheet['B4'] = '=SUM(B2:B3)'

# 格式化
sheet['A1'].font = Font(bold=True, color='FFFFFF')
sheet['A1'].fill = PatternFill('solid', fgColor='4472C4')
sheet['A1'].alignment = Alignment(horizontal='center')
sheet.column_dimensions['A'].width = 20

wb.save('output.xlsx')
```

## 编辑现有 Excel 文件

```python
from openpyxl import load_workbook

wb = load_workbook('existing.xlsx')
sheet = wb.active  # 或 wb['SheetName']

# 修改
sheet['A1'] = '新值'
sheet.insert_rows(2)
sheet.delete_cols(3)

# 新增 Sheet
new_sheet = wb.create_sheet('分析')
new_sheet['A1'] = '数据'

wb.save('modified.xlsx')
```

**注意：** `data_only=True` 读取计算后的值，但保存时会丢失公式！
```python
wb = load_workbook('file.xlsx', data_only=True)  # 读计算值
# ⚠️ 如果用 data_only=True 打开后保存，公式将永久丢失
```

---

## 公式重算（关键步骤）

openpyxl 写入的公式只是字符串，没有计算值。**使用 recalc.py 脚本重算：**

```bash
python scripts/recalc.py output.xlsx [timeout_seconds]
```

脚本功能：
- 自动配置 LibreOffice 宏
- 重算所有 Sheet 的所有公式
- 扫描所有单元格检查 Excel 错误（#REF!、#DIV/0! 等）
- 返回 JSON 格式的错误报告

```json
{
  "status": "success",           // 或 "errors_found"
  "total_errors": 0,
  "total_formulas": 42,
  "error_summary": {
    "#REF!": {
      "count": 2,
      "locations": ["Sheet1!B5", "Sheet1!C10"]
    }
  }
}
```

---

## 金融模型规范

### 颜色编码标准

| 颜色 | RGB | 用途 |
|------|-----|------|
| **蓝色文字** | (0,0,255) | 手动输入的假设值 |
| **黑色文字** | (0,0,0) | 所有公式和计算 |
| **绿色文字** | (0,128,0) | 引用同一工作簿其他Sheet的链接 |
| **红色文字** | (255,0,0) | 引用外部文件的链接 |
| **黄色背景** | (255,255,0) | 需要关注的关键假设 |

### 数字格式规范

| 类型 | 格式 | 示例 |
|------|------|------|
| 年份 | 文本字符串 | "2024"（不是 2,024） |
| 货币 | $#,##0 | 单位标注在表头 |
| 零值 | 显示为 "-" | `$#,##0;($#,##0);-` |
| 百分比 | 0.0% | 一位小数 |
| 倍数 | 0.0x | 估值倍数 |
| 负数 | 括号 | (123) 而非 -123 |

### 公式构建规则

- 所有假设（增长率、利润率、倍数等）放在独立的假设单元格
- 公式中用单元格引用而非硬编码值：`=B5*(1+$B$6)` 而非 `=B5*1.05`
- 确保所有投影期间的公式一致
- 用边界值测试（零、负数、极大值）

---

## 公式验证清单

### 必查项
- [ ] 测试 2-3 个样本引用是否拉取正确值
- [ ] 确认列映射（如第64列 = BL，不是 BK）
- [ ] 行偏移（DataFrame 第5行 = Excel 第6行）

### 常见陷阱
- [ ] NaN 处理：用 `pd.notna()` 检查空值
- [ ] 远端列：年度数据常在 50+ 列
- [ ] 除零错误：分母为零时用 IFERROR
- [ ] 跨 Sheet 引用：格式 `Sheet1!A1`
- [ ] 多重匹配：搜索所有出现而非只取第一个

---

## 工具选择指南

| 场景 | 推荐工具 |
|------|---------|
| 数据分析、批量操作 | **pandas** |
| 复杂格式、公式、图表 | **openpyxl** |
| 读取计算后的值 | `load_workbook(data_only=True)` |
| 超大文件读取 | `read_only=True` |
| 超大文件写入 | `write_only=True` |
| 公式重算 | `scripts/recalc.py`（LibreOffice） |

## 依赖

```bash
pip install openpyxl pandas
# LibreOffice（公式重算需要） — 见 office-toolkit
```

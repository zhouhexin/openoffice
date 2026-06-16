---
name: presentation-editing
description: PPT 演示文稿全能技能 — 读取/创建/编辑 .pptx 文件，支持文本替换、从零创建、模板编辑、设计规范、QA 验证。当用户提及 PPT、幻灯片、演示文稿、.pptx 文件时使用此技能。
file_types: [pptx, ppt]
triggers: [修改PPT, 改幻灯片, 替换标题, 修改内容, ppt编辑, 演示文稿, 创建PPT, 新建演示, 汇报, 路演, deck, slides]
---

# PPT 演示文稿全能编辑

## 快速参考

| 任务 | 方式 |
|------|------|
| 读取/分析内容 | `python -m markitdown presentation.pptx` |
| 编辑现有模板 | 解压 → 编辑 XML → 打包 |
| 从零创建 | `pptxgenjs`（Node.js） |

---

## 读取内容

```bash
# 文本提取
python -m markitdown presentation.pptx

# 原始 XML 访问
python ../office-toolkit/scripts/office/unpack.py presentation.pptx unpacked/
```

## 转为图片
```bash
python ../office-toolkit/scripts/office/soffice.py --headless --convert-to pdf output.pptx
pdftoppm -jpeg -r 150 output.pdf slide
# 输出: slide-01.jpg, slide-02.jpg, ...
```

---

## AI 编辑指令格式

```json
{
  "operations": [
    { "action": "replace_text", "find": "旧文本", "replace": "新文本", "slide": 3 },
    { "action": "replace_all", "find": "2024", "replace": "2025" }
  ]
}
```

| action | 参数 | 说明 |
|--------|------|------|
| `replace_text` | find, replace, slide? | 替换文本（可指定页码） |
| `replace_all` | find, replace | 全部幻灯片替换 |

---

## 模板编辑工作流

1. 解压 → 编辑 XML → 打包（与 docx 流程一致）
```bash
python ../office-toolkit/scripts/office/unpack.py presentation.pptx unpacked/
# 编辑 unpacked/ppt/slides/slide1.xml 等
python ../office-toolkit/scripts/office/pack.py unpacked/ output.pptx --original presentation.pptx
```

---

## 从零创建（pptxgenjs）

安装: `npm install -g pptxgenjs`

```javascript
const PptxGenJS = require('pptxgenjs');
const pptx = new PptxGenJS();

// 标题页
let slide = pptx.addSlide();
slide.background = { color: '1E2761' };
slide.addText('年度总结报告', {
  x: 0.5, y: 2, w: 9, h: 1.5,
  fontSize: 44, bold: true, color: 'FFFFFF',
  align: 'center'
});

// 内容页
slide = pptx.addSlide();
slide.addText('核心指标', {
  x: 0.5, y: 0.3, w: 9, h: 0.8,
  fontSize: 36, bold: true, color: '1E2761'
});

// 数据卡片
const stats = [
  { label: '营收', value: '1.2亿', color: '065A82' },
  { label: '增长率', value: '+15%', color: '028090' },
  { label: '客户数', value: '3,200', color: '2C5F2D' },
];
stats.forEach((s, i) => {
  slide.addShape('rect', {
    x: 0.5 + i * 3.1, y: 1.5, w: 2.8, h: 2,
    fill: { color: s.color }, rectRadius: 0.1
  });
  slide.addText(s.value, {
    x: 0.5 + i * 3.1, y: 1.8, w: 2.8, h: 1,
    fontSize: 36, bold: true, color: 'FFFFFF', align: 'center'
  });
  slide.addText(s.label, {
    x: 0.5 + i * 3.1, y: 2.7, w: 2.8, h: 0.5,
    fontSize: 16, color: 'CADCFC', align: 'center'
  });
});

pptx.writeFile({ fileName: 'report.pptx' });
```

---

## 设计规范

### 设计前必做

- **选择内容匹配的配色方案** — 不要默认蓝色
- **色彩主导** — 一个颜色占 60-70% 视觉权重，1-2个辅助色，1个强调色
- **深浅对比** — 标题页+结尾页用深色背景，内容页用浅色
- **视觉母题** — 选择 1 个标志性元素贯穿始终

### 推荐配色

| 主题 | 主色 | 辅色 | 强调色 |
|------|------|------|--------|
| **午夜蓝** | `1E2761` | `CADCFC` | `FFFFFF` |
| **森林绿** | `2C5F2D` | `97BC62` | `F5F5F5` |
| **珊瑚红** | `F96167` | `F9E795` | `2F3C7E` |
| **暖陶土** | `B85042` | `E7E8D1` | `A7BEAE` |
| **海洋蓝** | `065A82` | `1C7293` | `21295C` |
| **极简灰** | `36454F` | `F2F2F2` | `212121` |
| **青绿信** | `028090` | `00A896` | `02C39A` |
| **浆果紫** | `6D2E46` | `A26769` | `ECE2D0` |
| **樱桃红** | `990011` | `FCF6F5` | `2F3C7E` |

### 字体搭配

| 标题字体 | 正文字体 |
|---------|---------|
| Georgia | Calibri |
| Arial Black | Arial |
| Cambria | Calibri |
| Trebuchet MS | Calibri |

| 元素 | 字号 |
|------|------|
| 幻灯片标题 | 36-44pt 粗体 |
| 区域标题 | 20-24pt 粗体 |
| 正文 | 14-16pt |
| 说明文字 | 10-12pt 浅色 |

### 每页幻灯片规则

**每页都必须有视觉元素** — 图片、图表、图标、形状。纯文字页令人难忘。

**布局选择：**
- 双列（左文右图）
- 图标+文字行（圆底色图标 + 粗标题 + 描述）
- 2×2 或 2×3 网格
- 半出血图片 + 文字叠加
- 大数据标注（60-72pt 大数字 + 小标签）

### 避免的常见错误

- **不要重复同一布局** — 交替使用不同排版
- **不要居中正文** — 只居中标题，正文左对齐
- **不要字号对比不足** — 标题 36pt+ vs 正文 14-16pt
- **不要随意混合间距** — 统一 0.3" 或 0.5"
- **不要只美化一页** — 全程风格统一
- **不要纯文字幻灯片** — 加图片/图标/图表
- **永远不要在标题下加装饰线** — 这是 AI 生成的标志
- **低对比元素** — 图标和文字都要与背景有强对比

### 间距规范

- 最小边距 0.5"
- 内容块间距 0.3-0.5"
- 留出呼吸空间 — 不要填满每一寸

---

## QA 验证（必须执行）

### 内容检查
```bash
python -m markitdown output.pptx
```
检查：缺失内容、错别字、顺序错误。

**模板遗留检查：**
```bash
python -m markitdown output.pptx | grep -iE "xxxx|lorem|ipsum|placeholder"
```

### 视觉检查

转为图片后逐页检查：
- 元素重叠（文字穿透形状、线条穿过文字）
- 文字溢出或被裁切
- 元素间距不均（一处空旷一处拥挤）
- 边距不足（距离边缘 < 0.5"）
- 低对比度（浅色文字在浅色背景上）
- 文字框过窄导致过度换行

### 验证循环

1. 生成 → 转图片 → 检查
2. 列出发现的问题
3. 修复问题
4. **重新验证修改过的页面** — 一个修复常常引入新问题
5. 重复直到完整检查无新问题

---

## 依赖

```bash
pip install "markitdown[pptx]" Pillow
npm install -g pptxgenjs
# LibreOffice + Poppler — 见 office-toolkit
```

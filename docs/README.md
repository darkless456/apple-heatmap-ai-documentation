# 项目文档索引

中文技术说明集中在本目录，按需选读即可。

| 文档 | 适合场景 |
|------|-----------|
| [BUILD-FROM-ZERO.md](./BUILD-FROM-ZERO.md) | **从零实现**本项目的分阶段路线、验收标准、常见错误（**不拷贝仓库时的最佳路径**） |
| [ARCHITECTURE.md](./ARCHITECTURE.md) | 理解**整体架构**、**渲染管线**、**数据如何从指针流到屏幕**、FBO / ping-pong 等概念 |
| [DEVELOPER-GUIDE.md](./DEVELOPER-GUIDE.md) | **快速上手**：阅读顺序、心智模型、运行调试、资源清单、常见坑、**改哪里** |
| [SHADER-REFERENCE.md](./SHADER-REFERENCE.md) | **对着色器查表**：`draw`/`heat` 全部 **uniform**、RGB 通道语义、Leva 分组名、纹理格式 |

建议顺序：**从零搭** → [BUILD-FROM-ZERO](./BUILD-FROM-ZERO.md) 为主，辅以 ARCHITECTURE / SHADER-REFERENCE。**只读现有仓库** → **DEVELOPER-GUIDE → ARCHITECTURE → SHADER-REFERENCE**（若更关心公式与 uniform，可先读 SHADER-REFERENCE）。

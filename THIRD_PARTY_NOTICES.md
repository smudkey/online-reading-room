# 第三方组件说明

在线阅览室使用以下主要组件。各组件权利归对应作者，完整许可适用各自源代码及分发文件。

| 组件 | 用途 | 上游许可/地址 |
|---|---|---|
| React / React DOM / Scheduler | 界面 | MIT · https://github.com/facebook/react |
| Lucide | 图标 | ISC · https://github.com/lucide-icons/lucide |
| fflate | 压缩读取 | MIT · https://github.com/101arrowz/fflate |
| PDF.js | PDF画布与文字层 | Apache-2.0 · https://github.com/mozilla/pdf.js |
| foliate-js（固定提交78914ae，含本地兼容修补） | EPUB排版 | MIT · https://github.com/johnfactotum/foliate-js |
| Python | 服务运行时 | PSF许可 · https://www.python.org/ |
| FastAPI / Uvicorn | 本地Web服务 | MIT / BSD-3-Clause · https://fastapi.tiangolo.com/ · https://www.uvicorn.org/ |
| pypdf / Beautiful Soup / bleach | 文字与结构解析 | BSD-3-Clause / MIT / Apache-2.0 |
| pypdfium2 / PDFium | 公众版逐页栅格化试读，避免原 PDF 隐藏对象泄漏 | Apache-2.0 / BSD-3-Clause；参见 https://github.com/pypdfium2-team/pypdfium2 |
| Pillow | 封面缩略图验证与压缩 | HPND · https://github.com/python-pillow/Pillow/blob/main/LICENSE |
| OCRmyPDF | 本地OCR流程 | MPL-2.0 · https://github.com/ocrmypdf/OCRmyPDF |
| Tesseract | 文字识别 | Apache-2.0 · https://github.com/tesseract-ocr/tesseract |
| Ghostscript | OCR PDF处理依赖 | AGPL-3.0等，以镜像包版权文件为准 · https://www.ghostscript.com/ |
| Noto CJK | 中文字体 | SIL Open Font License · https://github.com/notofonts/noto-cjk |

前端主要依赖的完整许可位于`frontend/public/licenses/`，随前端构建分发于`/licenses/`；foliate-js原始许可也保留在vendor目录。运行镜像还包含Debian包及间接依赖，版本和版权文件可在镜像中通过`dpkg-query`及`/usr/share/doc/*/copyright`核对，对应源码可从同版本Debian仓库或上游获取。

应用源码仓库不发布预构建 Docker 镜像。若自行再分发镜像，请同时核对镜像所含系统组件的许可和对应源码分发义务。仓库不包含运营图书、数据库、签名私钥或线上配置。

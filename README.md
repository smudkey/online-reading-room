# 在线阅览室 · Online Reading Room

一个可自托管的在线图书馆。读者可以在浏览器里找书、试读、阅读和记录进度；管理员可以导入图书、整理书目、设置阅读权限并发布馆藏。单机部署使用 Docker Compose，数据保留在自己的服务器上。

## 在线演示

**[打开在线阅览室](https://1314188.xyz/)** · [浏览演示书库](https://1314188.xyz/catalogue)

访客可直接搜索馆藏、使用筛选条件并查看图书详情。登录后可按图书权限阅读或试读。下方截图展示同一网站的桌面界面；另有[移动端找书截图](docs/screenshots/mobile-catalogue.png)。

![在线阅览室桌面首页：顶部搜索和下方图书架](docs/screenshots/home.png)

*截图取自在线阅览室的网页界面。示例书名、封面和标签仅用于展示布局，仓库不包含运营馆藏或电子书原件。*

[完整部署指南](docs/deployment.md) · [阅读器排版说明](docs/reader-layout-guide.md) · [会员规则](docs/vip-membership.md)

## 主要功能

- **馆藏发现**：关键词搜索、分类和格式筛选、主题与书单、分页、公开书目详情；访客可浏览已发布的书目，阅读需要登录。
- **在线阅读**：PDF 原页按需读取，也支持文字重排；EPUB 保留原书样式。提供目录、进度同步、笔记、书签和个人书单。
- **图书管理**：支持上传及公开 HTTP(S) 链接导入，自动提取原书封面和元数据。可以编辑、保存为草稿、单本或批量发布。
- **阅读权限**：免费、限时免费和 VIP；可给账号授权单本书。普通读者默认可试读 PDF 原书前 15 页；其他文字格式按字符数限制。
- **站点管理**：可配置邮件验证、馆藏推荐、公告和评论，以及按月、季度、年或终身的会员套餐。订单由管理员人工核验，项目未内置在线支付网关。

## 快速体验

需要 Docker Engine 或 Docker Desktop，以及 Docker Compose v2。在源码目录执行：

~~~bash
cp .env.web.example .env.web
# Linux Docker Engine：给容器账号授予数据目录的写权限。
sudo install -d -m 0750 -o 10001 -g 10001 data/web
# 只在本机体验时，可把 .env.web 的 REGISTRATION_EMAIL_VERIFICATION 改为 0。
docker compose --env-file .env.web -f compose.web.yaml up -d --build
docker compose --env-file .env.web -f compose.web.yaml exec -T web cat /data/setup-token.txt
~~~

打开 [http://127.0.0.1:8876](http://127.0.0.1:8876)，按页面提示用一次性设置码建立管理员。然后进入管理后台，导入一份有权使用的样书，编辑并发布。默认书库为空。公网部署、HTTPS、邮件配置、备份、升级和故障排查见[完整部署指南](docs/deployment.md)。

Docker Desktop 上可用普通权限创建 `data/web`（PowerShell：`New-Item -ItemType Directory -Force data/web`），并用 `Copy-Item .env.web.example .env.web` 复制模板，其余 Docker 命令相同。

## 技术结构

前端为 React、TypeScript 和 Vite，使用 PDF.js 与 Foliate 排版；后端为 FastAPI 和 SQLite。Web 服务负责权限、书目及阅读接口，独立 Worker 负责 OCR、封面和索引等后台任务。两者共享持久数据目录。反向代理负责公网 HTTPS，容器端口默认只绑定本机。

| 路径 | 用途 |
| --- | --- |
| `frontend/` | 网站与阅读器 |
| `backend/app/` | API、导入、后台任务和数据库 |
| `backend/tests/` | 公众版接口和权限测试 |
| `deploy/` | 反向代理配置示例 |
| `docs/` | 部署与功能说明 |

## 数据与许可证

源码仓库不提供图书原件、运营数据库、访问令牌或服务器配置。运营者应只发布有权在线展示和传播的内容。试读由服务端限制；获得整本访问权限的用户仍可接收书籍数据，本项目不作为 DRM 系统。

项目自身代码采用 [MIT 许可证](LICENSE)。第三方组件仍适用其各自的许可，见[第三方组件说明](THIRD_PARTY_NOTICES.md)。

## 自愿赞助

本项目开源免费，所有代码可自由使用。

赞助完全自愿，仅用来鼓励作者持续维护项目。赞助后不提供任何承诺、咨询、定制或 bug 修复保证。

> 请理性打赏，量力而行。

<a href="docs/donations/wechat.png"><img src="docs/donations/wechat.png" width="200" alt="微信支付赞助二维码"></a>
<a href="docs/donations/alipay.png"><img src="docs/donations/alipay.png" width="200" alt="支付宝赞助二维码"></a>


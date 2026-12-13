# 在线阅览室部署指南

以下以 Ubuntu 24.04 LTS 为例。也可在安装 Docker Desktop 的电脑上试运行。命令中 `reader.example.com`、仓库地址和邮件配置均为示例，请换成自己的值。推荐为书库准备独立磁盘空间；大型 PDF、OCR 缓存和备份会随馆藏增长。

## 1. 准备主机与域名

安装 Docker Engine、Docker Compose v2、Git、Nginx 和 Certbot。新装 Ubuntu 可按下面的[官方仓库](https://docs.docker.com/engine/install/ubuntu/)方式安装 Docker；若已有正常工作的 Docker 与 Compose v2，跳过第一段。存在冲突的旧发行版 Docker 包时，先参照官方文档处理。

~~~bash
sudo apt update
sudo apt install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
~~~

安装反向代理和证书工具，并验证运行环境：

~~~bash
sudo apt update
sudo apt install -y git nginx certbot python3-certbot-nginx ca-certificates curl
sudo docker version
sudo docker compose version
~~~

在 DNS 添加指向主机公网 IPv4 的 A 记录；只有主机具备可用 IPv6 才添加 AAAA。云防火墙和主机防火墙允许入站 TCP 80/443，并保留管理员自己的 SSH 通道。应用端口 8876 只绑定回环地址，无需对外开放。以下命令使用 `sudo docker`，具备 Docker 操作权限时可省略 `sudo`。

## 2. 下载源码并配置数据目录

~~~bash
sudo install -d -m 0755 -o "$(id -u)" -g "$(id -g)" /srv/online-reading-room
REPO_URL='https://github.com/smudkey/online-reading-room.git'
git clone "$REPO_URL" /srv/online-reading-room/app
cd /srv/online-reading-room/app
sudo install -d -m 0750 -o 10001 -g 10001 /srv/online-reading-room/data
umask 077
cp .env.web.example .env.web
chmod 600 .env.web
~~~

若从本地源码目录部署，直接进入源码目录执行配置步骤即可。容器使用 UID/GID 10001；实际数据目录和容器内的 `/data` 对应。部署时勿挂载其他项目的数据目录。

编辑 `.env.web`。首次启动可以先使用以下值；配置 HTTPS 后再修改 Cookie 和地址：

~~~dotenv
READER_WEB_DATA=/srv/online-reading-room/data
READER_PORT=8876
PUBLIC_BASE_URL=
COOKIE_SECURE=0
FORWARDED_ALLOW_IPS=127.0.0.1
ALLOW_LOCAL_SETUP_CODE=0
REGISTRATION_EMAIL_VERIFICATION=1
~~~

| 变量 | 使用方法 |
| --- | --- |
| `PUBLIC_BASE_URL` | HTTPS 完成后填写网站根地址，如 `https://reader.example.com`，用于公开链接与密码重置 |
| `COOKIE_SECURE` | 生产 HTTPS 设为 `1`，仅本机 HTTP 试用设为 `0` |
| `REGISTRATION_EMAIL_VERIFICATION` | 公网保持 `1`，配置真实 SMTP 后开放读者自助注册；本机体验可选 `0` |
| `SMTP_HOST`、`SMTP_PORT`、`SMTP_FROM` | 由邮件服务商提供。发件地址须获该服务授权 |
| `SMTP_USERNAME`、`SMTP_PASSWORD` | 邮件服务的登录名及应用授权码；只存于服务器配置 |
| `SMTP_SSL`、`SMTP_STARTTLS` | 一般 587 端口使用 `0/1`；465 端口使用 `1/0`，具体以服务商为准 |
| `FORWARDED_ALLOW_IPS` | 信任 Web 容器实际看到的反向代理地址，不能设成 `*` |
| `VITE_TRIAL_CONTACT_WECHAT` | 可选的公共客服微信号。会写入前端静态文件，修改后需重建镜像；不应填入任何凭据 |

## 3. 构建并验证本机服务

~~~bash
sudo docker compose --env-file .env.web -f compose.web.yaml up -d --build
sudo docker compose --env-file .env.web -f compose.web.yaml ps
curl -fsS http://127.0.0.1:8876/api/health
~~~

首次构建需下载 Node、Python 和 OCR 相关依赖。Web 健康检查通过后，Worker 才会启动。若健康检查未通过，先查看：

~~~bash
sudo docker compose --env-file .env.web -f compose.web.yaml logs --tail=100 web worker
~~~

## 4. 设置 Nginx、HTTPS 与可信代理

复制 [Nginx 模板](../deploy/nginx-reading-room.conf.example)，将 `reader.example.com` 换为实际域名。若改了应用端口，也修改模板的 `proxy_pass`。

~~~bash
sudo install -m 0644 deploy/nginx-reading-room.conf.example /etc/nginx/sites-available/online-reading-room
sudoedit /etc/nginx/sites-available/online-reading-room
sudo ln -s /etc/nginx/sites-available/online-reading-room /etc/nginx/sites-enabled/online-reading-room
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
sudo certbot --nginx -d reader.example.com --redirect
sudo certbot renew --dry-run
~~~

Certbot 需要域名正确解析且 80/443 公网可达。单个域名只需一条 `-d`；如要为其他子域签发证书，应先配置其 DNS 与 Nginx。

启用 `PUBLIC_BASE_URL=https://reader.example.com` 和 `COOKIE_SECURE=1`。查询 Web 容器所连网络的网关：

~~~bash
WEB_ID=$(sudo docker compose --env-file .env.web -f compose.web.yaml ps -q web)
sudo docker inspect --format '{{range .NetworkSettings.Networks}}{{println .Gateway}}{{end}}' "$WEB_ID"
~~~

单机 Nginx 转发到 Docker 发布端口时通常由该网关与容器通信。将实际代理来源地址填入 `FORWARDED_ALLOW_IPS`；不同网络拓扑需核对实际来源。更新配置后：

~~~bash
sudo docker compose --env-file .env.web -f compose.web.yaml up -d
curl -fsS https://reader.example.com/api/health
~~~

## 5. 建立管理员并导入第一本书

在服务器终端获取一次性设置码：

~~~bash
sudo docker compose --env-file .env.web -f compose.web.yaml exec -T web cat /data/setup-token.txt
~~~

打开站点，在首次设置页填写用户名、邮箱、强密码和设置码。设置成功后该文件会被删除。不要复制设置码到公开文档、聊天或截图。已初始化的站点不应为重新获取设置码而删除数据库。

进入管理后台，上传一份有权传播的 PDF、EPUB、TXT 或 Markdown 样书，核对书名、作者、封面及权限后发布。用普通账号分别验证免费阅读、VIP 试读、登录退出、邮件验证码和重置密码。若启用线下收款，由站点运营者在后台另行配置和确认；本项目不提供第三方实时支付接口。

## 6. 备份、升级与恢复

持久目录包含 SQLite、上传的图书、封面及派生文件。SMTP 配置在 `.env.web` 中，证书由系统独立管理。备份包含用户数据，应存放于受限目录，对异机备份加密。示例在短暂停机时获取一致副本，归档路径按实际情况调整：

~~~bash
sudo install -d -m 0700 /var/backups/online-reading-room
sudo docker compose --env-file .env.web -f compose.web.yaml stop web worker
BACKUP="/var/backups/online-reading-room/reading-room-$(date +%Y%m%d-%H%M%S).tar.gz"
sudo sh -c 'umask 077; tar -czf "$1" -C /srv/online-reading-room data app/.env.web' sh "$BACKUP"
sudo tar -tzf "$BACKUP" >/dev/null
sudo docker compose --env-file .env.web -f compose.web.yaml start web worker
~~~

升级前先备份并记录当前版本。生产建议选择已审阅的发布标签，避免直接用不确定的分支：

~~~bash
git rev-parse --short HEAD
git fetch --tags
# 用实际发布标签替换 vX.Y.Z，然后去掉下一行开头的 #：
# git switch --detach vX.Y.Z
sudo docker compose --env-file .env.web -f compose.web.yaml up -d --build
curl -fsS https://reader.example.com/api/health
~~~

恢复时先停止服务，在另一目录或测试主机解包备份并检查内容，再把数据目录和环境配置指向已验证的副本；确认 UID/GID 10001 能写入数据目录。若新版本迁移了数据库，回滚应用版本时使用匹配的升级前备份。恢复后的配置可能包含旧授权码，必要时更换后再启动。

## 7. 常见问题

- **公网 502**：核对 `docker compose ps`、服务健康检查、Nginx 端口与 `proxy_pass`。
- **设置页或登录循环**：确认浏览器通过 HTTPS 访问、证书正常、`COOKIE_SECURE=1`，以及 Nginx 转发的协议和可信代理地址正确。
- **验证码没收到**：检查邮件服务的发件地址授权、端口、TLS 模式及出站连接。修改环境配置后重新创建 Web 服务。
- **书库始终为空**：新实例不包含运营数据，图书必须导入并发布后才会出现在公开书库。
- **上传报 413**：检查 Nginx 上传上限；应用还有自己的图书体积限制。
- **OCR 或封面任务卡住**：先查看 Worker 日志，确认共享数据目录可写、磁盘充足，以及图书原件可访问。

## 8. 开发验证

推荐 Node.js 24 和 Python 3.12。以下命令不连接生产服务，测试数据目录需为全新目录：

~~~bash
python3.12 -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements.txt pytest httpx2
(cd backend && DATA_DIR="$(mktemp -d)" RUN_WORKER=0 REGISTRATION_EMAIL_VERIFICATION=0 python -B -m pytest -q tests/test_web_*.py)
(cd frontend && npm ci && node --experimental-strip-types --test tests/*.test.ts && npm run build)
~~~


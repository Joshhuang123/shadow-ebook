# 📖 Shadow Ebook - 英语电子书阅读与跟读学习

免费开源的英语电子书阅读器，支持 EPUB 导入、点击查词、TTS 朗读、蓝思值计算，专为英语学习者设计。配套语法学习、跟读练习、词汇复习、家长监控。

![Python](https://img.shields.io/badge/Python-3.11+-blue.svg)
![License](https://img.shields.io/badge/License-MIT-green.svg)

---

## ✨ 功能特点

### 📖 电子书阅读
- **多格式导入** - EPUB / PDF / TXT / Word / Markdown / HTML，导入后自动转成可逐句读的书
- **点击查词** - 点击任意单词，即时显示中英文释义
- **艾宾浩斯复习** - 科学间隔复习，记单词更高效
- **AR/ATOS 值** - 实时计算阅读等级
- **TTS 朗读** - 点击句子自动朗读。语音来源可在家长页切换：微软 Edge TTS / 自建 OpenAI 兼容服务 / 平板自带语音，详见 [docs/TTS.md](docs/TTS.md)
- **本章原文练习** - 用当章的英文句子出填空题，答完可回看原句

### 🗣️ 跟读学习
- **句子朗读** - 点击句子自动播放，发音清晰自然
- **发音波形对比** - 录音后直观对比原音与录音的波形差异
- **跟读练习** - 录音对比，提升口语
- **课程理解题** - 配套课程中的练习

### 📊 学习统计
- **连续打卡天数** - 记录每日学习习惯
- **学习时长统计** - 近7天学习时长柱状图
- **词汇量测试** - 20题测试评估词汇水平
- **个性化书单推荐** - 根据词汇水平推荐合适书籍

### 📚 第一次读书

全新安装的阅读书架为空。跟读课程和个人书架分开管理。下载[原创试读短文](docs/first-book.txt)，在书架点「导入书籍」，通过家长验证后选中该文件。打开后可点词查义、翻到第二章，再返回书架试用「继续读」。

### 🎓 语法学习
- **KET (A2)** - 一般现在时、现在进行时、一般过去时、There be句型、be going to、情态动词、形容词比较级、频率表达、名词所有格、代词系统、介词用法、祈使句
- **PET (B1)** - 现在完成时、过去完成时、被动语态、条件句、间接引语、定语从句、情态动词完成时、used to、动名词/不定式、数量词、状语从句、并列连词
- 新概念英语青少版 2A 核心语法

### 👨‍👩‍👧 家长监控
- **学习时长统计** - 总时长、最近 7 天、连续打卡
- **掌握进度** - 词汇、语法、跟读分项进度
- **重置/清空数据** - 一键重置孩子的学习记录

### 📱 PWA 离线支持
- 可安装到桌面/主屏幕
- 通过 HTTPS 或 localhost 在线打开书，在目录点「保存本书到本机」。等按钮显示「已存本机」后，可在同一浏览器断网重开正文。查词、转写、复习和新书导入需要连接服务器。详见[同步和离线使用说明](docs/LEARNING-SYNC.md)。

### 🖼️ 推广素材
- [`promo/`](promo/) 目录里有一套现成的图文卡片(12 张,小红书 3:4 + X 16:9)
  和 24 秒短视频(竖版 + 横版),还有三套文案(小红书 / X / 朋友圈)
- 素材全部是**真实运行界面**截的,生成脚本也在仓库里,改文案重跑即可

---

## 🚀 快速开始

### 硬件要求

| 设备 | 用途 | 说明 |
|------|------|------|
| 老师电脑 / 服务器 | 运行服务 | Mac/Windows/Linux，需联网（TTS 走云端） |
| 学生平板 / 电脑 | 学习客户端 | iPad / Android 平板 / 笔记本，浏览器访问 |
| 路由器 | 同 WiFi | 平板和电脑需在同一局域网 |

> 平板无需安装 edge-tts。语音可以由电脑合成后推送过去，也可以选「平板自带语音」完全在设备上生成。

### 安装依赖

#### Mac / Linux

```bash
# 克隆项目
git clone https://github.com/你的用户名/shadow-learning.git
cd shadow-learning

# 创建虚拟环境并安装依赖
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt   # flask / edge-tts / pytest
```

#### Windows

```powershell
py -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

### 启动服务

#### 一键启动（Mac / Linux）

```bash
./start_lan.sh          # HTTP，局域网可访问
./start_https.sh        # HTTPS（iOS Safari 跟读需要 HTTPS 权限麦克风）
```

#### 手动启动

```bash
source venv/bin/activate
python3 app.py
```

启动后显示：
```
🦊 Shadow Learning
======================================
🔐 HTTPS 模式(自签名证书),session cookie 标记 Secure
🌐 本机访问: https://localhost:5002
📱 局域网访问: https://192.168.x.x:5002
```

> **iOS Safari 提示**：跟读功能需要麦克风权限，浏览器只在安全上下文（HTTPS）
> 下才给。所以「https + 设备信任了这个证书」两件事都得做到，
> 否则跟读页会明确提示原因，不会静默失败。信任步骤见下面的
> 「跟读能不能用：麦克风的硬门槛」。

#### 可选：装跟读识音（ASR）

没有语音识别模型时仍可阅读和听原声，录音无法转写。已安装识别模型但未配置 AI 点评时，可以转写并对照原文。

```bash
# 语音识别用 faster-whisper（不装 torch，省 2~3GB）
pip install -r requirements-dev.txt
```

国内下载走镜像会快很多（直连只有 93KB/s）：

```bash
pip install -i https://mirrors.aliyun.com/pypi/simple/ faster-whisper
```

模型 141MB，首次跟读时自动下载到 `~/.cache/shadow-whisper/`。
体积、加速方法和踩过的坑都写在 [`docs/ASR.md`](docs/ASR.md)。

只装跟读需要的最小集（不用整包 requirements-dev.txt，它还带 pywebview/PyAudio 这些桌面打包用的）：

```bash
pip install faster-whisper==1.2.1 av==15.1.0
```

`av` 必须钉在 15.1.0：faster-whisper 1.2.1 声明的是 `av>=11` 没上限，
但它调用的 `av.open(metadata_errors=...)` 在 av>=16 被移除了，装新版直接报错。

#### 跟读能不能用：麦克风的硬门槛

浏览器**只在安全上下文**里给麦克风（HTTPS，或 `http://localhost`）。
用局域网 IP 直连 `http://192.168.x.x:5002` 时 `navigator.mediaDevices`
整个是 `undefined`，`getUserMedia` 必失败 —— 这是浏览器的硬规则，不是代码 bug。

| 访问方式 | 跟读 |
|---|---|
| `http://localhost:5002` | ✅ 能用 |
| `http://192.168.x.x:5002` | ❌ 拿不到麦克风（页面会明确提示，不静默失败） |
| `https://192.168.x.x:5002` | ✅ 能用（**证书要先被设备信任**） |

**HTTPS 已经接好了**：证书在 `certs/` 时服务自动走 HTTPS（端口不变，还是 5002）。

```bash
bash scripts/gen_https_cert.sh     # 生成「本地 CA + 服务器证书」
bash start_https.sh                # 启动(会自动生成证书)
```

生成的是两级结构：

- `certs/ca.crt` —— **根证书，要装到设备上**（装一次就够，以后都不用再装）
- `certs/server.crt` / `server.key` —— 服务端自己用的叶子证书

**信任根证书**（每台要用麦克风的设备做一次）：

```bash
# Mac: 加进系统钥匙串（要输自己的密码）
sudo security add-trusted-cert -d -r trustRoot \
    -k /Library/Keychains/System.keychain certs/ca.crt
```

iPad / iPhone：把 `certs/ca.crt` 传到设备上（AirDrop / 邮件 / 微信文件传输助手），
「设置 → 通用 → VPN 与设备管理」装描述文件，再到「设置 → 通用 → 关于本机 →
证书信任设置」里打开「完全信任」。

> ⚠️ 只在 Safari 里点「访问此网站」**不够** —— 证书链不可信时浏览器直接
> `ERR_CERT_AUTHORITY_INVALID`，页面都打不开；就算点过去了也不是安全上下文，
> 照样不给麦克风。必须走上面的信任流程。

换局域网 IP 了不用重装根证书，重签叶子就行：

```bash
bash scripts/gen_https_cert.sh --leaf-only
```

也可以用 mDNS 名字访问 `https://<主机名>.lan:5002` —— 名字不变就不怕换 IP。

跟读的识别全部在本地跑（faster-whisper），**录音不出这台机器**。
以前阅读器侧栏用的是浏览器的 SpeechRecognition（音频发到 Google 云端，
国内还不通，表现为「读了没反应」），已经全部换成本地 ASR。

#### 可选：配 LLM（跟读点评文案）

转写和「哪个音不稳」是**本地算**的，不配 LLM 也能用。
LLM 只负责把它写成孩子看得懂的话（鼓励 + 针对性建议）。

| 环境变量 | 说明 |
|---|---|
| `LLM_PROVIDER` | `deepseek` / `minimax` / `moonshot`。**不设会自动挑**：看环境里配了谁的 key |
| `LLM_MODEL` | 覆盖默认模型名 |
| `DEEPSEEK_API_KEY` / `MINIMAX_API_KEY` / `MOONSHOT_API_KEY` | 对应厂商的 key |

没配或调用失败时，跟读反馈**照常显示**：转写、读错的词、哪个音不稳、
怎么发这个音 —— 全是本地算的。只有「鼓励文案」会退回到固定模板。

> 注意：配了 key 就意味着孩子的录音转写文本会发给你选的厂商。
> 不配也能用，不想要就别配。

---

## 📱 局域网访问

服务器运行后，其他设备也可访问，实现 **同一局域网共享 TTS 语音**。

**查找本机 IP：**
- Mac / Linux: `ifconfig | grep "inet " | grep -v 127.0.0.1`
- Windows: `ipconfig`

**手机 / 平板访问：**
1. 确保设备和电脑连着同一个 WiFi
2. 浏览器打开 `http://电脑IP:5002`
3. 例如电脑 IP 是 `192.168.1.100`，平板就打开 `https://192.168.1.100:5002`
   （有证书时服务走 HTTPS；平板要先信任根证书，见「跟读能不能用：麦克风的硬门槛」）

### 安装到 iPad / Android 平板

专为孩子设计，平板适配优化：
- **大按钮** - 便于小手点击
- **触摸优化** - 滑动翻页、点击查词
- **离线可用** - 提前保存本书后可断网读正文

**安装步骤：**
1. 用平板浏览器打开 `http://电脑IP:5002`
2. 点击浏览器分享按钮
3. 选择 "添加到主屏幕" 或 "安装应用"
4. 之后直接从桌面图标打开即可

---

## 🧭 页面导航

| 页面 | 路径 | 功能 |
|------|------|------|
| 电子书 | `/` 或 `/ebook` | 阅读电子书、查词、生词本 |
| 跟读学习 | `/tutor` | 跟读练习、波形对比 |
| 语法学习 | `/grammar` | KET/PET 语法讲解与练习 |
| 学习统计 | `/stats` | 打卡、时长、词汇测试、书单推荐 |
| 家长监控 | `/parent` | 学习时长、掌握进度、清除数据 |

---

## 📖 使用说明

### 电子书阅读

1. 打开 https://localhost:5002/ebook（有证书时）
2. 点击 **＋ 导入新书** 选择文件（可多选）
3. 选择章节，点击任意句子开始朗读
4. 点击单词查词，自动累计生词
5. 点击 **本章原文练习** 练习填空，题目不足时会提示。结果只用于本次练习

### 跟读练习

1. 进入 `/tutor`，选择学习内容（新概念 / Magic Tree House）
2. 点击 **🔊 听标准发音** 听原音
3. 点击 **🎤 开始跟读** 录音
4. 听自己的录音，对比波形
5. 完成所有句子后做理解测验

### 生词复习（艾宾浩斯）

1. 阅读时点击不认识的单词
2. 点击 **+ 生词本** 收藏
3. 第二天回来，系统会提醒复习
4. 复习后根据记忆曲线自动安排下次复习时间

### 添加新书

**入口在书架页标题行右边（`＋ 导入新书`），一直都在。**

1. 打开 **电子书** 页面
2. 点 **＋ 导入新书**（或 **导入文件夹** —— 一次导一整个目录）
3. 没登录会先问一句家长密码（4 位数字），输完接着导
4. **只选一本** → 弹出目录预览，勾掉不想要的章节（版权页、目录、试读），
   再点「导入选中的 N 章」
   **一次选多本** → 直接导，每本一行显示「几章 · 几句」
5. 解析完新书直接出现在书架上

> 选一本时弹出的**目录预览**：文件在服务器上暂存着，导入时带 token 就行，
> 不用再传一遍（50MB 的 PDF 在局域网上传两遍太慢）。暂存 1 小时后自动清掉。

支持 **EPUB / PDF / TXT / Word(.docx) / Markdown / HTML / MOBI(AZW3)**：

| 格式 | 说明 |
|---|---|
| `EPUB` | 最完整：有目录就按目录分章，没有就按标题猜 |
| `PDF` | 提取文字层；**扫描版（整页是图片）会明确拒绝**并提示先做 OCR |
| `TXT` / `Markdown` | 按空行分段，`Chapter N` / `第 N 章` 当作分章标题 |
| `Word (.docx)` | 按段落读 |
| `HTML` | 剥标签后按段落读 |
| `MOBI` / `AZW3` | Kindle 生态的旧格式，**只支持没加密的** |

导入时自动做这几件事：

- **分章分句** —— 和 EPUB 走同一套判定，孩子点词查义的行为完全一致
- **生成占位封面** —— TXT/PDF/Word 没有封面，会按书名生成一张布面书衣（含书脊）
- **算蓝思值** —— 导入时算一次存进库，之后每页句数直接读

> 导入限流是每小时 60 本。同一本书重复导入会被拦下并提示改名。

**带 DRM 的书导不进来**（这是最常见的情况，不是你的操作问题）：

从图书馆借的书（OverDrive / Libby）和 Kindle 买的大多带加密，
文件结构合法、后缀也是 `.epub`，但正文是加密的，任何自建阅读器都读不了。
程序会明确告诉你这一点，并指出去哪拿一份没加密的：
Standard Ebooks、Project Gutenberg、Internet Archive 都是免费的；
亚马逊从 2026 年 1 月起也支持下载部分 Kindle 书的「无 DRM EPUB」。

---

## 📚 推荐书单（蓝思值参考）

| 书名 | 蓝思值 | 适合年级 | 兴趣分类 |
|------|--------|----------|----------|
| Magic Tree House 系列 | 450-600L | 3-4 年级 | 冒险 |
| Percy Jackson 系列 | 590-650L | 5-6 年级 | 奇幻 / 神话 |
| Diary of a Wimpy Kid | 800L | 4-5 年级 | 校园 / 幽默 |
| Harry Potter #1 | 880L | 6 年级以上 | 奇幻 |
| Christmas in Camelot | 500L | 3-4 年级 | 冒险（节日） |

> 以上为选书参考。请自行导入有权使用的文本。

---

## ❓ 常见问题 FAQ

### Q: 平板上无法录音？
**A:** 检查平板浏览器是否授予了 **麦克风权限**。首次使用会弹出授权提示，请点击允许。
- iOS Safari：跟读必须在 HTTPS 站点下才能授权，请用 `./start_https.sh` 启动并信任自签名证书。
- Android Chrome：通常 `http://` 也可以授权。

### Q: 学生打不开页面？
**A:**
1. 确认平板和老师在同一个 WiFi
2. 确认老师电脑的服务还在运行（终端不要关闭）
3. 电脑的防火墙没有阻止 5002 端口
4. 尝试刷新页面或重启浏览器

### Q: 提示"无法访问麦克风"？
**A:** iOS Safari 需要用户主动点击录音按钮才会请求权限，不要让平板进入锁屏状态。

### Q: 声音播放有延迟？
**A:** 首次使用需要联网下载语音库（edge-tts 调用云端），之后会缓存到本地 `audio/tts/`。缓存目录有 2GB LRU 自动清理。

### Q: 数据会丢失吗？
**A:** 数据保存在浏览器 `localStorage`，清浏览器缓存会丢。家长可在 `/parent` 页面查看统计；老师建议每学期让学生截图保存或导出。

### Q: 需要 Python 几？
**A:** 3.12+。edge-tts 6.x+ 兼容 (CI 在 macos-latest + Python 3.12 跑全 test)。

### Q: 必须用 edge-tts 吗？
**A:** 不用。可以在 `extensions/tts.py` 顶部的 `VOICES` 列表改其它引擎/嗓音。但当前所有功能（缓存在 `audio/tts/`、LRU 按 atime 跟踪）都按 edge-tts 写。

### Q: 平板需要装什么？
**A:** 浏览器即可。推荐 Safari（iOS）或 Chrome（Android）。

---

## 📁 项目结构

```
shadow-learning/
├── app.py                  # Flask 入口 (HTML 页面路由 + extensions 注册)
├── extensions/             # 按域拆分的业务模块
│   ├── auth.py             # 家长 PIN 鉴权 + 登录/接口限流
│   ├── books.py            # 书籍 CRUD + EPUB 解析 + 多格式导入分派 + 路径穿越防御
│   ├── kg.py               # 知识图谱:语法前置 + 教材单元/考纲对照 + 掌握度
│   ├── import_stage.py     # 导入暂存区(预览一次、导入用 token)
│   ├── book_formats.py     # TXT/PDF/DOCX/HTML → 统一 book_data 转换器
│   ├── courses.py          # 课程内容 + 理解题
│   ├── db.py               # SQLite 连接 + schema + 首启 JSON→DB 迁移
│   ├── parent_data.py      # 家长统计/词汇/设置 CRUD + PIN 改密 + 导出
│   ├── pwa.py              # PWA 壳 (theme.js / sync.js / manifest / SW)
│   └── tts.py              # edge-tts 朗读 + LRU 缓存 + 预生成后台线程
├── web/
│   ├── index.html          # 电子书阅读器(同时为 Capacitor Android 入口)
│   ├── tutor.html          # 跟读辅导界面
│   ├── grammar.html        # 语法学习
│   ├── stats.html          # 学习统计
│   ├── parent.html         # 家长仪表盘
│   ├── theme.js            # 日/夜主题 token
│   ├── sync.js             # 数据上报
│   ├── a11y.js             # 模态框焦点陷阱
│   ├── manifest.json       # PWA 配置
│   ├── service-worker.js   # 离线缓存
│   └── kid-touch.css       # 触摸优化样式
├── android/                # Capacitor Android 壳工程（npm run sync 后可编译 APK）
│                           # 注: android/app/src/main/assets/public/ 由 cap sync 生成,已 gitignore
├── capacitor.config.json   # Capacitor 配置（webDir=web）
├── package.json            # npm 依赖 + scripts (sync / android)
├── scripts/
│   └── gen_https_cert.sh   # 自签名 HTTPS 证书生成
├── certs/                  # HTTPS 证书（已 gitignore）
├── tests/                  # 67 个 guard test (见下方"测试与 CI")
├── data/
│   ├── shadow.db           # SQLite (books / parent_section / vocab_reviews /
│   │                       #  book_progress / sentence_mastery / parent_pin /
│   │                       #  dict_cache),首启生成;旧单行 blob 自动拆表迁移
│   ├── shadow.log          # INFO 日志(gitignore)
│   └── covers/             # 书籍封面图
└── audio/
    └── tts/                # TTS 缓存音频（LRU 自动清理)
```

---

## 📦 打包为 Android App

项目已经配置好 Capacitor 壳工程，可以打包成 Android APK / AAB 安装在平板上。依赖服务端的功能仍需配置网络连接。

**前置条件**：本机装了 Node.js 18+ 和 Android Studio（首次构建会下载 Gradle + Android SDK）。

**构建步骤：**

```bash
# 1. 安装 npm 依赖（仅首次或 Capacitor 升级时）
npm install

# 2. 把 web/ 同步到 android/app/src/main/assets/public/
#    注意：android/app/src/main/assets/public/ 已经在 android/.gitignore 里被排除，
#    不要手动 commit 这个目录。每次改完 web/ 都要跑一次。
npm run sync     # 等价于: npx cap sync android

# 3. 在 Android Studio 中打开 android/ 目录构建 APK：
#    - Open → 选择 android/
#    - 等 Gradle sync 完 → Build → Build Bundle(s) / APK(s) → Build APK(s)
#    - APK 输出在 android/app/build/outputs/apk/debug/
#
# 或者用命令行：
cd android && ./gradlew assembleDebug
```

> **更新 web 后的重新打包**：改完 `web/` 里的文件，跑一次 `npm run sync`，然后重新构建 APK。`web/fonts/` 字体文件会跟着一起打包进 APK，离线可用。

---

## 🛠️ 技术栈

| 功能 | 技术方案 |
|------|----------|
| Web 服务器 | Flask (Python) |
| 前端 | 原生 HTML / CSS / JS |
| 语音合成 | Microsoft edge-tts (免费) |
| 词典 API | dictionaryapi.dev + MyMemory |
| 发音评分 | Web Speech API |
| 离线支持 | Service Worker (PWA) |
| 主题系统 | CSS `:root` + theme.js 日/夜循环 |
| Android 壳 | Capacitor |

---

## 🔒 安全说明

- **家长监控** (`/parent`) 用 PIN 码保护，PIN 以 SHA-256 哈希存储，不存明文
- **会话 Cookie** 标记 `HttpOnly + SameSite=Lax`，不可被前端 JS 读取
- **登录限流**：5 次错误后锁定 15 分钟（`extensions/auth.py:LOCKOUT_SEC`）
- **路径遍历防护**：所有 EPUB 导入、书籍读取都校验 book_id 格式
- **录音/跟读** 仅在用户主动点击时请求麦克风权限
- **会话密钥** 自动持久化到 `data/.secret`（mode 0600），重启不丢
- **4 层 security header**（CSP / X-Frame-Options / nosniff / Referrer-Policy）由 `app.py:_add_security_headers` 全局注入
- **TTS 失败** 统一返回 `retryable + retry_after` 字段，前端可自动重试；15s 超时防止 worker 挂死

⚠️ **本服务默认监听 `0.0.0.0:5002`（局域网可访问）**。如需在公网部署，请务必：
1. 改成 HTTPS（`./start_https.sh` 或反向代理 nginx + Let's Encrypt）
2. 重新生成 `data/.secret`（`rm data/.secret && python3 app.py` 会自动生成 64 位 hex + 0600 权限）
3. 加防火墙白名单

---

## 🧪 测试与 CI

### 单元测试(guard tests,~0.2s)

```bash
source venv/bin/activate
python -m pytest -q --ignore=tests/e2e
```

**87 个 test, 8 个文件**(R8/R9 加了 rate_limit + epub_helpers 套件),覆盖:

- 路径遍历防御(合法 / 非法 book_id 矩阵)
- 家长 PIN(默认 0000 / 错 PIN / 5 次锁 15 分钟 / 改 PIN 后旧 PIN 失效 / 同值拒绝 / 剩余次数)
- TTS LRU 缓存淘汰(最旧 atime / 0 字节优先 / 容量触发)
- TTS 失败模式(空文本 / 限流 / edge-tts 异常 / 超时 / 静默失败)
- EPUB 解析(分句缩写 / 数字小数 / 标题误判 / container.xml 三种情况 / 封面 meta)
- Security header(CSP / XFO / nosniff / Referrer-Policy,HTML 路由也走)

### E2E 测试(Playwright,~30+ 用例,ubuntu-latest)

测"真浏览器里跑出来的行为":5 页跳转、`data-action` 路由分发、防 inline onclick 回归、主题切换亮度验证。

```bash
pip install pytest playwright
playwright install --with-deps chromium   # Linux 加 --with-deps
python -m pytest tests/e2e/ -v
```

**完整文档**:`docs/E2E.md`(架构 / 写新测试 / 故障排查 / 已知 skip)

### CI

`.github/workflows/test.yml` 在 push / PR 时跑**两个并行 job**:
- `unit` 跑 guard tests(macos-latest + Python 3.12)
- `e2e` 跑 Playwright 套件(ubuntu-latest + Python 3.12 + Chromium)

改 `auth.py` / `tts.py` / `books.py` 漏掉测试会被 CI 拦住。改页面 HTML / 加新路由,建议在 `tests/e2e/` 加对应浏览器回归。

---

## 🚀 Production Deployment

### 一、Docker(推荐 — 评审能 30 秒起服务)

```bash
# 1. 自签证书(本地测试)
bash scripts/gen_https_cert.sh

# 2. docker compose 一键起
docker compose up -d --build

# 3. 看日志
docker compose logs -f

# 4. 健康检查
curl -k https://localhost:5002/healthz    # → {"status":"ok"}
# 没有证书时用 http://localhost:5002/healthz
```

数据持久化在 `./data/`,镜像只装 `requirements.txt` 里 3 个生产依赖(Flask / edge-tts / gunicorn)。

### 二、直接 gunicorn(无 Docker)

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt

# 后台跑(SECRET_KEY 自动生成在 data/.secret)
gunicorn -w 2 -k gthread --threads 4 -b 0.0.0.0:5002 \
    --access-logfile - --error-logfile - wsgi:app
```

### 三、安全 checklist(评审会被问)

- ✅ SECRET_KEY:`data/.secret` 首次启动自动生成(chmod 0600),生产建议改用 `SHADOW_SECRET` 环境变量注入
- ✅ HTTPS:本服务默认 HTTP,**生产必须** nginx + Let's Encrypt 反代,不要让 gunicorn 直接绑 SSL
- ✅ Session:HTTPONLY + SAMESITE=Lax + Secure(HTTPS 时),8 小时滑动过期
- ✅ CSP / X-Frame-Options / nosniff / Referrer-Policy:app.py 全局注入
- ✅ PIN:scrypt(n=2^14)+ per-instance salt + hmac.compare_digest
- ✅ 限流:登录 + 关键 API 都有 IP 级 rate limit
- ✅ 数据备份:`bash scripts/backup.sh`,建议 cron 每日凌晨

### 四、运维小坑(踩过的)

| 现象 | 原因 / 修法 |
|---|---|
| iOS Safari 录音没反应 | 必须 HTTPS(自签证书需 Safari 信任) |
| 浏览器提示证书错误 | 自签证书正常现象,生产换 Let's Encrypt |
| `gunicorn` 启动失败 `ModuleNotFoundError: extensions` | 工作目录要在仓库根,容器里已 `WORKDIR /app` |
| SQLite 偶发 "database is locked" | WAL 模式已开 + autocommit;若还出现说明并发写超过 8 worker,降 worker 数 |
| 时区不对 | 容器环境设 `TZ=Asia/Shanghai`,镜像默认走 UTC |

### 五、环境变量

| 变量 | 用途 | 默认 |
|---|---|---|
| `SHADOW_SECRET` | Flask session 签名密钥(优先于 .secret 文件) | 自动生成 |
| `GUNICORN_WORKERS` | worker 进程数 | 2 |
| `GUNICORN_THREADS` | 每 worker 线程数 | 4 |
| `GUNICORN_TIMEOUT` | 请求超时(秒) | 60 |
| `TZ` | 时区 | UTC(容器) |

---

## 🤖 Claude Code 实战项目

本项目从 R1 到 R14(共 14 轮迭代)与 [Claude Code](https://claude.com/claude-code) 协作完成,典型场景:

- **架构与拆分** — Flask 模块边界(`extensions/*.py` 每文件头声明 `Owns / Does NOT own`)、SQLite WAL + thread-local 连接、scrypt(n=2¹⁴)+ per-instance salt 做家长 PIN 哈希
- **安全 hardening** — CSP / X-Frame-Options / nosniff / Referrer-Policy 4 层 header;HTTPONLY + Secure + SameSite=Lax cookie;登录 + API IP 级 rate limit;`hmac.compare_digest` 防时序攻击
- **EPUB / TTS 鲁棒性** — `container.xml` 三种结构兼容、OPF metadata 优先于文件名猜封面、15s 超时 + `retryable/retry_after` + LRU 缓存 + pregenerate 后台线程
- **生产化** — gunicorn + docker-compose + `/healthz` + 8h SESSION 滑动过期 + `scripts/backup.sh` cron 备份 + 完整部署 README
- **质量门** — 182 个测试 17 文件,本地 `pytest` + GitHub Actions CI 全程绿,改 `auth.py / tts.py / books.py` 漏测会被 CI 拦住

适合作为 Claude Code 在**生产级 Python 项目**中持续协作的参考案例。

---

## 📝 License

MIT License - 免费商用、学习、修改

## 🙏 鸣谢

本项目参考了以下优秀资源：

- **[interaminense/learning-english](https://github.com/interaminense/learning-english)** - 英语学习综合资源库，整合了丰富的听说读写全阶段学习资源

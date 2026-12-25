# Baby’s Log — 宝宝成长时间线

简约、温馨的手绘纸质风宝宝成长记录网站，照片存储方式与 `sites/gallery` 保持一致（**Cloudflare R2**），支持直接部署至 **Cloudflare Pages（`*.pages.dev`）**。

## 特性
- **手绘蜡笔时间轴**：左侧固定蜿蜒手绘曲线，随滚动以暖砖红色实时描绘成长轨迹，精确到具体日期（`YYYY.MM.DD`）与出生天数/月龄。
- **同一天多图叠放**：同一日期有多张照片时，自动合并为可交互的叠放相片卡，点击翻阅切换，支持展开宫格与全屏大图查看。
- **Cloudflare R2 存储**：与 `sites/gallery` 共用同一套 `S3_*` 环境变量规范，构建时自动从 R2 读取照片列表与 EXIF 日期生成 `dist/data/timeline.json`，原始照片不入 Git 仓库。

## 环境变量（与 `sites/gallery` 保持一致）

参考 [.env.template](./.env.template)：

```env
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
S3_BUCKET_NAME=
S3_REGION=auto
S3_PREFIX=baby/
S3_CUSTOM_DOMAIN=https://pub-xxxx.r2.dev
```

> 可直接复用 `gallery` 同一个 R2 存储桶，只需把 `S3_PREFIX` 设为 `baby/`（或单独建一个 bucket）。

## 部署到 Cloudflare Pages (`*.pages.dev`)

1. 将本仓库推送到 GitHub（`.env`、`photos/`、`photos-web/`、`dist/` 均已在 `.gitignore` 中忽略）。
2. 在 **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git** 选择该仓库。
3. 构建配置填写：
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
4. 在 **Settings → Environment variables** 添加上面的 7 个 `S3_*` 环境变量即可自动构建并分配 `*.pages.dev` 域名。

## 日常添加新照片

1. 将新照片放入本地 `./photos/`，先压缩生成轻量网页图：
   ```bash
   python3 sync_photos.py
   ```
2. 本地配置好 `.env` 后，一键上传至 Cloudflare R2（自动跳过已上传文件，保留拍摄时间戳元数据）：
   ```bash
   npm run upload
   ```
   （如需上传未压缩原图，运行 `npm run upload -- --raw`。）
3. 如需给某一天写标题、寄语或手绘下划线高亮词，编辑 [data/notes.json](./data/notes.json) 后提交推送即可触发 Cloudflare Pages 自动重新构建。

## 本地预览

```bash
npm run dev
```

打开 `http://localhost:8765` 查看；访问 `http://localhost:8765/?demoStack=1` 可直接预览同日多图叠放效果。

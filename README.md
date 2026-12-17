# 拾页笔记（桌面版）

面向文字创作者的浅色纸面无限画布写作工具——用撕边纸片、关系连线、独立创作资产库、WPS 风格成稿导出与 DeepSeek 写作助手，让长文构思与非线性编排像摊开一叠纸一样自然。

---

## 下载安装包

请前往本仓库右侧（或下方）的 **[Releases 发布页](https://github.com/YMY59693676/shiyebiji-releases/releases/latest)** 下载对应系统的安装包：

| 适用系统 | 推荐文件 | 说明 |
| :--- | :--- | :--- |
| **Windows（安装版）** | `ShiyeBiji-Windows-Setup-*.exe` | 标准安装向导，自动创建桌面快捷方式 |
| **Windows（便携版）** | `ShiyeBiji-Windows-Portable-*.exe` | 免安装，双击即用，笔记自动持久保存 |
| **macOS（M1 / M2 / M3 / M4 芯片）** | `ShiyeBiji-macOS-arm64-*.dmg` | 适用于 2020 年底及之后的 Apple Silicon Mac |
| **macOS（Intel 芯片）** | `ShiyeBiji-macOS-x64-*.dmg` | 适用于较早的 Intel 处理器 Mac |

---

## macOS 首次打开提示说明

由于个人作品未购买苹果开发者付费签名，macOS 首次打开时可能会提示 **“无法验证开发者”** 或 **“已损坏，无法打开”**。只需操作一次即可永久正常使用：

1. 双击下载的 `.dmg`，将 **「拾页笔记」** 图标拖入右侧 **Applications（应用程序）** 文件夹。
2. 打开 Mac 自带的 **「终端（Terminal）」** 应用，粘贴并回车执行下面一行命令：
   ```bash
   xattr -cr /Applications/拾页笔记.app
   ```
3. 之后即可在启动台或应用程序中直接双击打开「拾页笔记」。

---

## 数据与隐私说明

- 所有画布、撕边纸片、创作资产与透明 PNG 配图均保存在你本机的软件专属目录中，清理浏览器缓存不会影响软件数据。
- 软件内置「导出 JSON 备份 / 导入备份」以及 WPS / Word `.docx` 成稿导出，方便跨设备迁移与交稿。
- 若启用内置 DeepSeek 写作助手并填写个人 API Key，该 Key 仅保存在本机，不会随备份文件导出。

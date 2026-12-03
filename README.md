# 1000亿分之一 · 自动领奖开包助手

给 [100bcards.com](https://100bcards.com/)（《1000亿分之一》/ 1 in 100 Billion）用的浏览器用户脚本（油猴脚本）。

挂着不动，它会自动：

- 领升级宝箱、关升级弹窗
- 领市场奖励（15 分钟货架 / 5 分钟基础包 / 等级里程碑的免费黄金名人包）
- 把所有种类的卡包开下去：基础、稀有、黄金、国别、时代、主题、名人、前世、同名
- 20 级后自动用官方的「基础包连抽」，一次连开到底
- 统计已开包、新卡、SSR/UR，并在面板里记录出货

纯前端脚本，只模拟玩家点击，不写游戏内部变量，不改存档结构。

## 安装

- **一键安装（GitHub）**：<https://raw.githubusercontent.com/AnnoFire/-----/main/gacha-helper.user.js>
- **国内网络打不开 raw？用 jsDelivr 镜像**：<https://cdn.jsdelivr.net/gh/AnnoFire/-----@main/gacha-helper.user.js>

步骤：

1. 先装一个用户脚本管理器：
   - Chrome / Edge / Firefox：[Tampermonkey](https://www.tampermonkey.net/) 或 [Violentmonkey](https://violentmonkey.github.io/)
   - Safari（macOS / iOS）：App Store 的 **Userscripts**
   - 安卓：X浏览器自带脚本管理，或 Firefox + Tampermonkey
2. 打开上面任意一个链接，管理器会弹出安装页，点「安装」。
   - 也可以：下载本仓库的 [`gacha-helper.user.js`](./gacha-helper.user.js)，在管理器面板「实用工具 → 从文件导入」。
3. 打开 <https://100bcards.com/>，右下角出现「抽卡助手」面板即成功。

> 站点在部分网络下需要代理才能访问。浏览器走系统代理即可，和脚本无关。

## 使用

1. 点面板上的 **开始**，按钮变成「暂停」即开始工作。
2. 状态栏会显示当前动作：`开包：国别稀有包 剩 3` / `基础包连抽中…` / `等待卡包（市场 / 宝箱）`。
3. 点 `—` 收起面板，点 `×` 收成右下角小胶囊。

### 选项

| 选项 | 说明 |
| --- | --- |
| 自动领升级宝箱 | 关掉就只开包，不领宝箱 |
| 自动领市场奖励 | 关掉就不进市场 |
| 自动开包（全部卡包） | 总开关 |
| 包含前世 / 同名包 | 关掉就跳过这两种需要输入名字的包 |
| 跳过翻牌动画（更快） | 开：撕开立刻回主页开下一包；关：一张张翻完 |
| 基础包用官方「连抽」 | 20 级后选到基础包时，直接点官方的「基础包连抽」，一次连开到底 |
| 名字包用名 | 前世 / 同名包使用的名字，最多 20 字 |
| 开包顺序 | 高价值优先（默认）/ 按库存 / 基础包优先 |

### 关于名字包

游戏规则是「同名同结果」：前世回忆包用同一个名字，永远开出同一个人。想测自己的「前世」就把名字改成真名；只想收集不同角色，可以隔一段时间改一次。

## 手机上用

**详细图文步骤见 [MOBILE.md](./MOBILE.md)**（安卓 X浏览器 / Firefox + Tampermonkey / iPhone Userscripts 三套完整教程）。

简要版：

- **安卓**：推荐 X浏览器（自带脚本管理，打开脚本链接直接装）；或 Firefox + Tampermonkey。Chrome 安卓版不支持。
- **iPhone / iPad**：Safari 装 App Store 的 **Userscripts**，在设置里允许扩展访问 `100bcards.com`，Safari 打开脚本链接后点「AA → Userscripts」安装。
- 面板在手机上默认缩成右下角小胶囊，点开才是完整面板。
- 切到别的 App 或锁屏，系统会冻结页面，脚本随之暂停，切回来自动继续；iOS 的 Safari 会在站点 7 天不访问后清掉本地存储（游戏存档），建议定期在游戏内备份。

## 常见问题

**面板没出现？** 确认管理器已启用、脚本已开启；Edge 需要在扩展详情里打开「允许用户脚本」；刷新页面再看。

**挂在后台不动了？** 浏览器会节流后台标签页的动画，脚本检测到页面隐藏会主动暂停，切回前台自动继续。

**市场一直显示「等待卡包」？** 卡包用完后要等市场刷新或升级宝箱，脚本会自动轮询。

**会封号 / 坏存档吗？** 游戏是纯前端单机，没有账号和后端校验；脚本只做正常点击。仍然建议先用游戏自带功能导出一份存档。

**游戏更新后失效？** 脚本只依赖页面上的固定 id（`#pouch`、`#tray`、`#levelChest`、`#marketButton` 等）。如果官方改版，面板会报「切换卡包失败 / 撕包未开始」，把日志发出来，按新结构改选择器即可。

## 更新

脚本头部已经写好自动更新地址：

```js
// @downloadURL https://raw.githubusercontent.com/AnnoFire/-----/main/gacha-helper.user.js
// @updateURL   https://raw.githubusercontent.com/AnnoFire/-----/main/gacha-helper.user.js
```

以后改完脚本，把 `@version` 加一、push 就行；装过的人在管理器里点「检查更新」就能升级（Tampermonkey 默认也会定期自动检查）。

> raw.githubusercontent.com 在部分网络下打不开，会导致更新检查失败，但已安装的脚本照常运行；安装时可以用上面的 jsDelivr 镜像。

## 免责

个人自用脚本，与游戏作者无关。请自行承担使用风险，不要用于商业用途。

本仓库规则只作为视频演示用途，考虑到兼容性，通用性，不能满足所有人的需求，请fork到自己仓库根据自己实际情况进行修改。  
  
**稳定，高性价比的专线机场**  
**[机场官网](https://a.qichiyu.com/dog)**

https://github.com/qichiyuhub/rule

## 参考配置

https://raw.githubusercontent.com/qichiyuhub/rule/refs/heads/main/config/mihomo/config/mihomo.yaml

## 常用资源

### 内核与文档

- mihomo（Clash Meta 内核）：https://github.com/MetaCubeX/mihomo
- Mihomo 官方文档（Meta-Docs）：https://github.com/MetaCubeX/Meta-Docs
- sing-box（通用代理平台内核）：https://github.com/SagerNet/sing-box

### 路由器与命令行工具

- OpenClash（OpenWrt 上的 Mihomo 插件）：https://github.com/vernesong/OpenClash
- OpenClash 内核（meta）：https://github.com/vernesong/OpenClash/tree/core/master/meta
- OpenWrt-nikki（OpenWrt 上的 Mihomo 透明代理插件）：https://github.com/nikkinikki-org/OpenWrt-nikki
- ShellCrash（Linux / 路由器 / NAS 脚本化管理工具）：https://github.com/juewuy/ShellCrash

### 客户端

- Clash Verge Rev（Windows / macOS / Linux，Tauri 轻量客户端）：https://github.com/clash-verge-rev/clash-verge-rev
- Clash Party（原 Mihomo Party，跨平台桌面端）：https://github.com/mihomo-party-org/clash-party
- Clash Nyanpasu（Windows / macOS / Linux 多内核客户端）：https://github.com/libnyanpasu/clash-nyanpasu
- FlClash（原 chen08209/FlClash，Android / 桌面端 Flutter 客户端）：https://github.com/concord-net/FlClash
- ClashMetaForAndroid（Android 端 Mihomo 客户端）：https://github.com/MetaCubeX/ClashMetaForAndroid

### 控制面板

- zashboard（Mihomo 控制面板）：https://github.com/Zephyruso/zashboard
- metacubexd（MetaCubeX 官方 Web 面板）：https://github.com/MetaCubeX/metacubexd
- Yacd-meta（Yacd 的 Meta 增强版面板）：https://github.com/MetaCubeX/Yacd-meta

### 规则集与 Geo 数据

- meta-rules-dat（GeoSite/GeoIP，含 `.mrs`）：https://github.com/MetaCubeX/meta-rules-dat/tree/meta/geo
- ios_rule_script（blackmatrix7，各类应用分流规则）：https://github.com/blackmatrix7/ios_rule_script
- Loyalsoldier/clash-rules（经典 Clash 规则集）：https://github.com/Loyalsoldier/clash-rules
- Loyalsoldier/v2ray-rules-dat（增强版 `geoip.dat` / `geosite.dat`）：https://github.com/Loyalsoldier/v2ray-rules-dat
- ACL4SSR（老牌分流与订阅转换规则）：https://github.com/ACL4SSR/ACL4SSR
- DustinWin/ruleset_geodata（面向 Mihomo / sing-box 的 `.mrs` 与 Geo 数据）：https://github.com/DustinWin/ruleset_geodata
- SukkaW/Surge（高精度规则集参考）：https://github.com/SukkaW/Surge

### 广告拦截规则

- AWAvenue-Ads-Rule（秋风广告规则，面向 App/SDK 去广告）：https://github.com/TG-Twilight/AWAvenue-Ads-Rule
- anti-AD（中文环境去广告与隐私保护 DNS 列表）：https://github.com/privacy-protection-tools/anti-AD
- Adblock4limbo（limbopro，广告拦截规则）：https://github.com/limbopro/Adblock4limbo

### 订阅管理与图标资源

- Sub-Store（多订阅聚合、筛选与转换工具）：https://github.com/sub-store-org/Sub-Store
- subconverter（经典订阅转换后端）：https://github.com/tindy2013/subconverter
- Koolson/Qure（图标等资源）：https://github.com/Koolson/Qure
- Orz-3/mini（图标与配置美化资源）：https://github.com/Orz-3/mini

## 秘钥管理

- 公开配置：`config/me/my-configdns.yaml`，不含任何秘钥，可直接提交。
- 私有覆写模块：`config/me/my-secrets.conf`，含订阅链接、账号密码、DoH token，已被 `.gitignore` 忽略。首次使用时复制 `config/me/my-secrets.conf.example` 并填入真实值。
- 在 OpenClash 运行状态页点 **Overwrite Module**，上传 `my-secrets.conf`，匹配配置选 `all`，打开开关后重启插件。

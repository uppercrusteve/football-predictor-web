# 足球预测 Web 应用（football-predictor-web）

[![CI](https://github.com/uppercrusteve/football-predictor-web/actions/workflows/ci.yml/badge.svg)](https://github.com/uppercrusteve/football-predictor-web/actions/workflows/ci.yml)


基于 `football-parlay-engine` 构建的零依赖中文足球预测与分析 Web 应用。后端由 Node.js 原生 TypeScript 类型剥离直接运行，前端使用原生 HTML / CSS / ES Module，无需打包构建或第三方依赖。

## 功能模块

1. **赛程预测**：按比赛日期获取赛程，支持联赛筛选与排序，展示期望进球（xG）、1X2 概率条、最可能比分、置信度、市场对比，以及全盘口 EV 表和 6×6 比分概率热力图。
2. **球队对决**：选择已训练联赛中的任意两支球队，支持可选输入 1X2 市场赔率，查看预测详情、近期 5 场战绩与历史交锋记录。
3. **串关推荐**：自动生成稳健 / 均衡 / 进取三种风格的 2–4 串推荐，结合分数凯利公式与每日敞口限制计算建议注码。
4. **赔率换算**：支持 6 种赔率格式互转、4 种去水算法（Shin / 比例 / 幂次 / 对数）、单注 EV 与凯利计算、串关组合赔率与联合概率计算。
5. **模型回测**：使用本地捆绑的两赛季数据进行样本外滚动前推回测，展示 LogLoss / Brier / 准确率对比、概率校准柱状图、串关累计盈亏曲线与价值单腿统计。

## 启动方式

需要 Node.js >= 22.6：

本项目通过相对路径 `../football-parlay-engine` 引用配套的预测引擎与本地训练数据，请将两个仓库克隆为同级目录（例如 `football-parlay-engine/` 与 `football-predictor-web/` 同在父目录下）。仅覆盖数据目录可设置 `FPW_DATA_DIR`，引擎代码路径保持不变。

```bash
git clone https://github.com/uppercrusteve/football-parlay-engine.git
git clone https://github.com/uppercrusteve/football-predictor-web.git
cd football-predictor-web
npm start
```

启动后访问 `http://localhost:8790`。

运行单元测试：

```bash
npm test
```

CI 在 Ubuntu 上用 Node 22 / 24 执行 `FPW_OFFLINE=1 npm test`（项目要求 Node.js >= 22.6；Node 20 不支持直接运行 `.ts` 测试文件）。

## 环境变量

| 变量 | 说明 | 默认值 |
|---|---|---|
| `PORT` | HTTP 服务监听端口 | `8790` |
| `FPW_OFFLINE` | 设为 `1` 时跳过联网拉取，直接使用本地 CSV 训练数据 | 未设置 |
| `FPW_DATA_DIR` | 本地 CSV 赛季数据目录 | `../football-parlay-engine/data` |
| `API_FOOTBALL_KEY` | 可选，API-Football 密钥（增强赛程与赔率） | 未设置 |
| `FOOTBALL_DATA_ORG_KEY` | 可选，football-data.org 密钥 | 未设置 |
| `ODDS_API_KEY` | 可选，The Odds API 密钥 | 未设置 |

## 架构说明

- `server/engine.ts`：唯一引用 `football-parlay-engine` 的桥接层。
- `server/state.ts`：模型加载与离线降级（联网拉取 25 秒超时后自动回退到本地 CSV）。
- `server/enrich.ts`：预测结果增强（中文化联赛名、盘口报价、6×6 热力图、近期状态与交锋）。
- `server/backtest.ts`：样本外前推回测与结果缓存。
- `server/api.ts`：纯函数式 API 路由处理器。
- `server/index.ts`：HTTP 服务与静态资源托管。
- `public/`：纯原生中文前端页面。

## 免责声明

模型概率仅为统计估计，不保证盈利；请理性投注，遵守当地法律法规，未成年人不得参与。

## 许可

本项目原创代码以 MIT License 发布，见 [LICENSE](LICENSE)。第三方组件、数据源与依赖声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

# Seedance Script Director

中文短剧 / 小说转视频分镜导演技能（Skill）。把中文小说、短剧脚本、场景大纲或粗分镜，转成可直接复制到即梦 / Seedance 2.0 的视频分镜提示词；用户明确要求时才追加生成标准化的角色卡（腰部以上半身肖像）、场景资产（干净空镜）、道具资产（白底）。

默认只交付分镜；资产只在用户点名时输出，且严格套用对应模板。

## 维护与使用约定

- 作者：Aaron（微信：huzhengsoso）
- 本 SKILL 禁止售卖，禁止二次修改。

## 目录结构

```
seedance-script-director3/
├── SKILL.md                主技能定义：核心角色、参考路由、分镜流程、台词/资产规则、最终自检接线
├── agents/
│   └── openai.yaml         任务接口：展示名、短简介、默认提示词（技能名 $seedance-script-director）
└── references/             知识库：按任务按需路由读取
    ├── 格式模板类：storyboard-format、character-card-template、scene-asset-template、prop-asset-template
    ├── 风格/影像类：style-core-reference、video-tone-reference、color-tone-reference
    ├── 润色类：revision-polish
    ├── 表演/对白类：emotion-action-library、dialogue-tone-reference、camera-language-reference
    ├── 空间/战斗类：positioning-reference、combat-choreography-reference
    └── 自检清单：self-check（输出前逐条核对）
```

## 使用说明

- 默认模式：输入故事 / 小说片段 / 剧本 / 场景大纲 → 输出完成版三段式（`【基础设定】`、`【声音】`、`【画面内容】`），并在每条镜头末尾按需使用 7 个视觉模块框架；默认每组 `00-15秒`，用户指定其他时长时按指定时长生成。
- 用户明确要求时：按顺序追加角色卡、场景资产、道具资产；只要求资产时不加分镜。
- 已有分镜的二次修改 / 润色 / 完善 / 情绪导演：按 `revision-polish.md` 标准化重写，保留用户剧情事实、台词、关系与时间顺序。


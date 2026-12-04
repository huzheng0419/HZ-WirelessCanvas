#!/usr/bin/env node
'use strict';

const DEFAULT_API_BASE_URL = 'http://127.0.0.1:18766/api';
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const { AsyncLocalStorage } = require('node:async_hooks');
const apiTransport = new AsyncLocalStorage();
const API_BASE_URL = String(
  process.env.CANVAS_API_BASE_URL || process.env.T8_CANVAS_API_BASE_URL || DEFAULT_API_BASE_URL,
).replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = Math.max(1000, Number(process.env.CANVAS_API_TIMEOUT_MS || 30000));
const SERVER_VERSION = '1.3.0';

const tools = [
  {
    name: 'canvas_list',
    description: '列出当前画布及其名称、节点数量和更新时间。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'canvas_get',
    description: '读取指定画布的完整数据，包括 nodes、edges、viewport 和 nextNodeSerialId。传 nodeIds 时只返回这些节点（可选带相关连线），用于大画布按需读取；返回里的 truncated 标记说明这不是全量。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        materialsOnly: { type: 'boolean', description: '只读取素材清单，返回图片、视频和音频的名称、节点ID、URL、资产ID和用途。可配合 nodeIds 缩小范围。' },
        materialQuery: { type: 'string', description: 'materialsOnly=true 时按素材名称、节点标题、资产用途或编号搜索，例如 天禧。' },
        nodeIds: {
          type: 'array',
          items: { type: 'string' },
          description: '可选。只要这些节点，按传入顺序返回；不传则返回全部节点。',
        },
        includeEdges: {
          type: 'boolean',
          description: '可选，默认 true。传 nodeIds 时，是否连带返回两端都在结果集内的连线；传 false 则 edges 返回空数组。',
        },
        fullCanvas: {
          type: 'boolean',
          description: '内置 Agent 可传 true 取消对本轮目标节点的默认筛选。需要指定节点时直接传 nodeIds。',
        },
      },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_create',
    description: '新建一个空画布。',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: '画布名称，默认“画布1”。' } },
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_update',
    description: '用完整画布快照整体更新节点、连线和视口。revision 必须来自构建本次更新时读取的完整 canvas_get；版本冲突时重新读取并应用所需变更。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        nodes: { type: 'array', description: 'React Flow 节点数组。' },
        edges: { type: 'array', description: 'React Flow 连线数组。' },
        viewport: { type: 'object', description: '画布视口，例如 {x: 0, y: 0, zoom: 1}。', additionalProperties: true },
        nextNodeSerialId: { type: ['number', 'string'], description: '下一个节点序号。' },
        allowEmpty: { type: 'boolean', description: '是否允许用空节点覆盖已有画布，默认 false。' },
        revision: { type: 'integer', minimum: 0, description: '读取完整画布快照时得到的 data.revision。' },
      },
      required: ['canvasId', 'nodes', 'edges', 'revision'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_rename',
    description: '修改画布名称。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        name: { type: 'string', description: '新的画布名称。' },
      },
      required: ['canvasId', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_auto_save',
    description: '将当前画布导出到用户配置的自动保存目录。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        nodes: { type: 'array', description: 'React Flow 节点数组。' },
        edges: { type: 'array', description: 'React Flow 连线数组。' },
        viewport: { type: 'object', description: '画布视口。', additionalProperties: true },
        nextNodeSerialId: { type: ['number', 'string'], description: '下一个节点序号。' },
      },
      required: ['canvasId', 'nodes', 'edges'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_delete',
    description: '永久删除画布及其本地数据。必须显式传入 confirm=true。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        confirm: { type: 'boolean', description: '确认永久删除，必须为 true。' },
      },
      required: ['canvasId', 'confirm'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_execute_commands',
    description: '把一组画布命令交给当前打开的画布执行。支持创建/选择/删除/定位/修改节点、连线、视口和运行节点。删除命令必须带 confirm=true。给图像节点提供参考图时，优先用 canvas_prepare_image，或先建立上传素材节点再连线；兼容写入 data.referenceImages 时会自动改建上传素材节点、连线并补齐 @imageN 引用，图片地址不会留在图像节点内部。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID，建议填写当前画布 ID。' },
        commands: { type: 'array', description: '画布命令数组。update_node_data 的 data 只填写要改的字段。根据旧值生成补丁时，可用 expectedData 提供相关字段旧值，变化后会拒绝写入。' },
        wait: { type: 'boolean', description: '是否等待前端执行完成，默认 true。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数，默认 300000。' },
      },
      required: ['commands'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_command_status',
    description: '用原命令编号回读排队、运行和保存结果。适用于等待超时或连接断开以后核对原命令。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID。' },
        commandId: { type: 'string', description: '原画布命令编号。' },
      },
      required: ['commandId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_run_all',
    description: '运行当前画布的全部可执行节点，沿用画布的拓扑顺序。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID。' },
        wait: { type: 'boolean', description: '是否等待运行完成，默认 true。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数，默认 1800000。' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_run_node',
    description: '运行画布中的指定节点，适用于图片、视频、音频、LLM、RunningHub 等可执行节点。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID。' },
        nodeId: { type: 'string', description: '要运行的节点 ID。' },
        wait: { type: 'boolean', description: '是否等待前端接收并执行，默认 true。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数，默认 300000。' },
      },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_cancel_run',
    description: '请求当前画布停止批量运行和正在排队的节点任务。',
    inputSchema: {
      type: 'object',
      properties: { canvasId: { type: 'string', description: '目标画布 ID。' } },
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_import_media',
    description: '将本机文件、网址或 data URL 导入当前画布，自动创建上传素材节点；已有图片URL会复用。单次最多50项。严格视频引用应优先使用canvas_prepare_video.references。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID。' },
        sources: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }] }, description: '本机文件路径、http(s) 图片网址、data URL，或图片内容块 {type:"image",data:"base64",mimeType:"image/png"}。' },
        kind: { type: 'string', enum: ['image', 'video', 'audio'], description: '素材类型，默认根据扩展名判断。' },
        wait: { type: 'boolean', description: '是否等待画布创建节点，默认 true。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数。' },
      },
      required: ['sources'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_prepare_video',
    description: '创建视频工作流。传 references 时启用严格模式：图像/视频/音频逐项解析为单素材节点，按种类顺序生成 @imageN/@videoN/@audioN，校验每个素材都有 token、每个 token 都有素材，并拒绝任何多余上游媒体。兼容原有 images 参数。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID。' },
        targetNodeId: { type: 'string', description: '已有视频节点 ID。与严格 references 配合使用，更新提示词和素材连线，只准备不提交。省略时新建节点。' },
        replaceMaterialEdges: { type: 'boolean', description: '明确允许移除目标旧素材线，保留其他入线。默认 false。' },
        images: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }] }, description: '图片本机路径、http(s) 网址、data URL，图片内容块，或带 sourceNodeId/url 的当前画布素材引用；已存在的画布素材不会重复上传。' },
        references: {
          type: 'array',
          description: '严格参考素材列表。顺序在每种媒体内保留；token按图像、视频、音频分组连续编号。每项必须能在提示词中找到对应token。',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['image', 'video', 'audio'] },
              path: { type: 'string', description: '本机素材路径' },
              url: { type: 'string', description: '已有画布URL、http(s) URL或data URL' },
              sourceNodeId: { type: 'string', description: '已有素材节点。多素材节点必须同时提供所选素材的准确 url。' },
              referenceKey: { type: 'string', description: 'promptTemplate中的稳定引用键，默认使用assetId' },
              assetId: { type: 'string', description: '稳定资产ID' },
              role: { type: 'string', description: '该素材在本次镜头中的用途' },
              providerRole: { type: 'string', enum: ['reference', 'first_frame', 'last_frame'], description: '视频生成中的参考角色；首尾帧只用于图像。' },
              sha256: { type: 'string', description: '素材文件指纹' },
              name: { type: 'string', description: '显示文件名' },
              label: { type: 'string', description: '上传节点显示标签' },
            },
            required: ['kind'],
            additionalProperties: false,
          },
        },
        strictReferences: { type: 'boolean', description: '传references时默认启用严格校验。' },
        prompt: { type: 'string', description: '最终视频提示词。传references且没有promptTemplate时，必须包含与全部参考素材一一对应的@token。' },
        promptTemplate: { type: 'string', description: '推荐用于严格模式。使用{{ref:资产ID}}稳定占位符，MCP按references顺序替换为最终@token；模板内禁止手写数字媒体token。' },
        allowNumericPrompt: { type: 'boolean', description: '仅用于人工确认过数字token语义的兼容调用；默认false。自动执行不应开启。' },
        duration: { type: 'number', description: '视频时长（秒）。' },
        resolution: { type: 'string', description: '视频分辨率，例如720p、1080p。' },
        ratio: { type: 'string', description: '视频比例，例如16:9、9:16。省略时沿用画布上次手动选择的兼容比例。' },
        generateAudio: { type: 'boolean', description: '是否生成音频。' },
        frameMode: { type: 'string', description: '首尾帧模式；references中的first_frame/last_frame会自动推导。' },
        videoNodeType: { type: 'string', enum: ['video', 'seedance', 'seedance-2-5', 'cd-video', 'video-gen'], description: '视频节点类型，默认 seedance。' },
        autoRun: { type: 'boolean', description: '是否创建后立即提交视频任务，默认 true。' },
        mentionIndexes: { type: 'array', items: { type: 'number' }, description: '需要 @ 的图片序号，从 1 开始；默认全部。' },
        at: { type: 'object', description: '画布坐标，例如 {x:0,y:0}。', additionalProperties: false },
        wait: { type: 'boolean', description: '是否等待画布接收命令，默认 true。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数。' },
      },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_find_nodes',
    description: '按节点 ID、类型、标签或内容搜索画布节点，返回节点摘要和位置。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        query: { type: 'string', description: '搜索关键词，可匹配 ID、类型、标签和节点文本。' },
        type: { type: 'string', description: '按节点类型过滤。' },
        limit: { type: 'number', description: '最多返回数量，默认 50。' },
      },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_bind_materials',
    description: '把指定素材连接至已有图像或视频节点，并原子更新提示词中的素材引用。按节点编号或 ID 定位。按文件名或 URL 选取上传节点内的图片时，本次在该组选择的图片用于生成，其余同组图片排除。只准备素材。可引用聊天素材键 chat-image1 等。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string' },
        targetNodeId: { type: 'string', description: '目标节点 ID 或画布编号，例如 #196。' },
        expectedPrompt: { type: 'string', description: '计划绑定时读取的原提示词。若目标提示词已变化，暂停绑定。' },
        sourceNodeIds: { type: 'array', items: { type: 'string' }, description: '素材节点 ID 或编号。每个节点的兼容素材都会被引用。' },
        references: {
          type: 'array', description: '精确选择单个素材或聊天引用。',
          items: { type: 'object', properties: {
            referenceKey: { type: 'string', description: '供提示词引用的稳定键，例如 character 或 chat-image1。' },
            sourceNodeId: { type: 'string', description: '来源节点 ID 或编号。' },
            kind: { type: 'string', enum: ['image', 'video', 'audio'] },
            url: { type: 'string', description: '用于精确选中该节点中的某一项素材。文件名相同时用准确 URL 区分。' },
            name: { type: 'string', description: '无 URL 时，使用 canvas_get 返回的完整文件名（含扩展名）选中某一项。' },
          }, required: ['referenceKey'] },
        },
        promptTemplate: { type: 'string', description: '可选的新提示词。每处素材引用使用 {{ref:引用键}}。旧提示词引用了将排除的图片时，需提供更新后的提示词。' },
      },
      required: ['targetNodeId'],
    },
  },
  {
    name: 'canvas_set_mentions',
    description: '根据视频/图片节点的上游素材自动写入 @image1 等引用。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        nodeId: { type: 'string', description: '要设置提示词引用的节点 ID。' },
        prompt: { type: 'string', description: '新的提示词；不填则使用节点现有提示词。' },
        mentionIndexes: { type: 'array', items: { type: 'number' }, description: '要引用的图片序号，从 1 开始；默认全部。' },
        wait: { type: 'boolean', description: '是否等待画布执行，默认 true。' },
      },
      required: ['canvasId', 'nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_wait_task',
    description: '等待画布节点任务完成或失败，并返回节点结果。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        nodeId: { type: 'string', description: '任务节点 ID。' },
        timeoutMs: { type: 'number', description: '最长等待时间，默认 30 分钟。' },
        intervalMs: { type: 'number', description: '轮询间隔，默认 1000 毫秒。' },
      },
      required: ['canvasId', 'nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_get_outputs',
    description: '读取节点生成的图片、视频、音频地址、状态、任务 ID 和错误信息。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        nodeId: { type: 'string', description: '节点 ID；不填则读取所有有输出的节点。' },
      },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_validate_workflow',
    description: '检查节点、连线、提示词和上游素材，提交任务前发现常见配置问题。',
    inputSchema: {
      type: 'object',
      properties: { canvasId: { type: 'string', description: '画布 ID。' } },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_prepare_image',
    description: '创建参考图生图流程。传references时启用严格模式：截图、角色、场景和道具逐项复用或建立单素材节点，生成稳定@imageN映射，并拒绝缺失/多余token和额外上游图片。适合高清锚点修复。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        images: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'object', additionalProperties: true }] }, description: '参考图片路径、网址、data URL、图片内容块，或带 sourceNodeId/url 的当前画布素材引用；已存在的画布素材不会重复上传。' },
        targetNodeId: { type: 'string', description: '已有图像节点 ID。与严格 references 配合使用，更新提示词和素材连线，只准备不提交。省略时新建节点。' },
        replaceMaterialEdges: { type: 'boolean', description: '明确允许移除目标旧素材线，保留其他入线。默认 false。' },
        references: {
          type: 'array',
          description: '严格参考图片列表。建议第一项为低清截图，其后按人物从左到右和场景/道具顺序排列。',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['image'] },
              path: { type: 'string' },
              url: { type: 'string' },
              sourceNodeId: { type: 'string' },
              referenceKey: { type: 'string' },
              assetId: { type: 'string' },
              role: { type: 'string' },
              sha256: { type: 'string' },
              name: { type: 'string' },
              label: { type: 'string' },
            },
            required: ['kind'],
            additionalProperties: false,
          },
        },
        sourceNodeIds: { type: 'array', items: { type: 'string' }, description: '直接复用当前画布中的图片素材节点 ID；不填则按 images 的 URL 自动匹配。' },
        prompt: { type: 'string', description: '生图提示词。' },
        promptTemplate: { type: 'string', description: '严格模式推荐。使用{{ref:资产ID}}，禁止手写数字媒体token。' },
        strictReferences: { type: 'boolean', description: '传references时默认启用。' },
        allowNumericPrompt: { type: 'boolean', description: '只有人工确认数字token语义时才开启。自动流程禁用。' },
        sizeLevel: { type: 'string', enum: ['1K', '2K', '4K'], description: '输出尺寸级别，高清锚点默认2K。' },
        aspectRatio: { type: 'string', description: '输出比例，例如16:9、9:16、Auto。省略时沿用画布上次手动选择的兼容比例。' },
        maxReferences: { type: 'number', description: '允许的最大参考图数量，默认7，最高30。' },
        imageNodeType: { type: 'string', enum: ['image-v4', 'image'], description: '图像节点类型，默认 image-v4。' },
        providerId: { type: 'string', enum: ['volcengine', 'doubao-image-cli'], description: '显式选择火山方舟或豆包 CLI 作为图像节点来源。' },
        model: { type: 'string', description: '图像模型 ID。豆包 CLI 的 Seedream 5.5 技能使用 seedream-55。' },
        autoRun: { type: 'boolean', description: '是否立即提交生图，默认 true。' },
        wait: { type: 'boolean', description: '是否等待画布接收命令，默认 true。' },
      },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_apply_template',
    description: '将内置工作流模板添加到当前画布。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '画布 ID。' },
        templateId: { type: 'string', enum: ['tpl-text-to-image', 'tpl-image-to-video', 'tpl-llm-rewrite', 'tpl-storyboard', 'tpl-suno'], description: '内置模板 ID。' },
        autoRun: { type: 'boolean', description: '是否添加后立即运行，默认 false。' },
        wait: { type: 'boolean', description: '是否等待画布接收命令，默认 true。' },
      },
      required: ['templateId'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_tidy_layout',
    description: '整理画布排版：按连线依赖从左到右排列，上游节点永远排在下游节点左侧；无连线的独立节点按素材在左、生成居中、输出在右兜底归类，组框内的成员也按依赖重排、组框随成员重新包围。只移动位置，不删除也不生成；默认有选中就整理选中，否则整理整张画布。',
    inputSchema: {
      type: 'object',
      properties: {
        canvasId: { type: 'string', description: '目标画布 ID。' },
        scope: { type: 'string', enum: ['auto', 'selected', 'all'], description: '整理范围：auto（默认，有选中整理选中，否则全部）、selected、all。' },
        gap: { type: 'number', description: '同一列内节点的纵向间距，默认 40。' },
        columnGap: { type: 'number', description: '相邻层级之间的水平间距，默认 140。' },
        maxRows: { type: 'number', description: '无连线独立节点的换列数，默认 10。' },
        wait: { type: 'boolean', description: '是否等待画布接收命令，默认 true。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数。' },
      },
      required: ['canvasId'],
      additionalProperties: false,
    },
  },
  {
    name: 'provider_list',
    description: '列出已配置的 AI 平台（火山引擎、天翼云、移动云、xixiapi、AIStarsLab 等）及其启用状态、图像/视频/对话模型清单和默认模型，用于确定图像或视频任务可用的 providerId 和 model。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'image_generate',
    description: '直接向指定平台提交图像生成任务并等待结果，成品自动保存到本地。无需在画布上建节点。',
    inputSchema: {
      type: 'object',
      properties: {
        providerId: { type: 'string', description: '平台 ID，可用 provider_list 查询，例如 volcengine、xixiapi、aistarslab。' },
        model: { type: 'string', description: '图像模型名；不填使用平台默认图像模型。' },
        prompt: { type: 'string', description: '图像提示词。' },
        size: { type: 'string', description: '图像尺寸，例如 1024x1024、2048x2048，按平台支持填写。' },
        n: { type: 'number', description: '生成数量，默认按平台规则。' },
        images: { type: 'array', items: { type: 'string' }, description: '参考图 URL 或本地文件路径数组。' },
        timeoutMs: { type: 'number', description: '等待超时毫秒数，默认 600000。' },
      },
      required: ['providerId', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_submit',
    description: '向支持异步任务的平台（xixiapi、AIStarsLab、天翼云、移动云等）提交视频生成任务，立即返回 taskId；之后用 video_query 轮询结果。',
    inputSchema: {
      type: 'object',
      properties: {
        providerId: { type: 'string', description: '平台 ID，可用 provider_list 查询。' },
        model: { type: 'string', description: '视频模型名；不填使用平台默认视频模型。' },
        prompt: { type: 'string', description: '视频提示词。' },
        duration: { type: 'number', description: '视频时长（秒），按平台支持填写。' },
        resolution: { type: 'string', description: '分辨率，例如 480p、720p、1080p。' },
        aspect_ratio: { type: 'string', description: '画面比例，例如 16:9、9:16、1:1。' },
        images: { type: 'array', items: { type: 'string' }, description: '参考图 URL 或本地文件路径数组（图生视频）。' },
        videos: { type: 'array', items: { type: 'string' }, description: '参考视频 URL 或本地文件路径数组（视频延展/参考）。' },
        audios: { type: 'array', items: { type: 'string' }, description: '参考音频 URL 或本地文件路径数组。' },
        generate_audio: { type: 'boolean', description: '是否生成同步音频。' },
        camerafixed: { type: 'boolean', description: '是否固定镜头（一镜到底）。' },
        watermark: { type: 'boolean', description: '是否带平台水印。' },
        seed: { type: 'number', description: '随机种子。' },
        frameMode: { type: 'string', description: '多参考图帧模式，例如 auto、first_frame、last_frame。' },
        providerParams: { type: 'object', description: '平台专属参数透传对象，例如 {generate_audio:true}。', additionalProperties: true },
        timeoutMs: { type: 'number', description: '提交等待超时毫秒数，默认 120000。' },
      },
      required: ['providerId', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_generate',
    description: '同步方式生成视频：提交任务并一直等待视频完成，成品自动保存到本地。适合火山引擎等仅支持同步等待的平台，调用可能耗时数分钟到数十分钟。',
    inputSchema: {
      type: 'object',
      properties: {
        providerId: { type: 'string', description: '平台 ID，可用 provider_list 查询。' },
        model: { type: 'string', description: '视频模型名；不填使用平台默认视频模型。' },
        prompt: { type: 'string', description: '视频提示词。' },
        duration: { type: 'number', description: '视频时长（秒）。' },
        resolution: { type: 'string', description: '分辨率，例如 480p、720p、1080p。' },
        aspect_ratio: { type: 'string', description: '画面比例，例如 16:9、9:16、1:1。' },
        images: { type: 'array', items: { type: 'string' }, description: '参考图 URL 或本地文件路径数组。' },
        videos: { type: 'array', items: { type: 'string' }, description: '参考视频 URL 或本地文件路径数组。' },
        audios: { type: 'array', items: { type: 'string' }, description: '参考音频 URL 或本地文件路径数组。' },
        generate_audio: { type: 'boolean', description: '是否生成同步音频。' },
        camerafixed: { type: 'boolean', description: '是否固定镜头（一镜到底）。' },
        watermark: { type: 'boolean', description: '是否带平台水印。' },
        seed: { type: 'number', description: '随机种子。' },
        frameMode: { type: 'string', description: '多参考图帧模式，例如 auto、first_frame、last_frame。' },
        providerParams: { type: 'object', description: '平台专属参数透传对象。', additionalProperties: true },
        timeoutMs: { type: 'number', description: '整体等待超时毫秒数，默认 3600000（1 小时）。' },
      },
      required: ['providerId', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_query',
    description: '查询异步视频任务状态；完成时返回自动保存到本地的视频地址。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'video_submit 返回的任务 ID。' },
        providerId: { type: 'string', description: '提交任务的平台 ID，用于服务重启后恢复查询。' },
        timeoutMs: { type: 'number', description: '查询超时毫秒数，默认 60000。' },
      },
      required: ['taskId', 'providerId'],
      additionalProperties: false,
    },
  },
  {
    name: 'video_wait',
    description: '等待异步视频任务完成或失败并返回本地成品地址。提交视频任务后调用一次即可阻塞到终态，无需反复轮询 video_query。',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'video_submit 返回的任务 ID。' },
        providerId: { type: 'string', description: '提交任务的平台 ID，用于服务重启后恢复查询。' },
        timeoutMs: { type: 'number', description: '最长等待毫秒数，默认 1800000（30 分钟）。' },
        intervalMs: { type: 'number', description: '轮询间隔毫秒数，默认 5000。' },
      },
      required: ['taskId', 'providerId'],
      additionalProperties: false,
    },
  },
];

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function writeMessage(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function textResult(value, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    content: [{ type: 'text', text }],
    isError,
  };
}

function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('工具参数必须是 JSON 对象');
  }
  return value;
}

function requireString(args, key) {
  if (typeof args[key] !== 'string' || !args[key].trim()) {
    throw new Error(`参数 ${key} 必须是非空字符串`);
  }
  return args[key].trim();
}

function requireArray(args, key) {
  if (!Array.isArray(args[key])) throw new Error(`参数 ${key} 必须是数组`);
  return args[key];
}

function inferMediaKind(name, fallback) {
  if (fallback) return fallback;
  const ext = path.extname(String(name || '').split('?')[0]).toLowerCase();
  if (['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg', '.m4a', '.flac'].includes(ext)) return 'audio';
  return 'image';
}

function mimeFromName(name, kind) {
  const ext = path.extname(String(name || '').split('?')[0]).toLowerCase();
  const map = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  };
  if (map[ext]) return map[ext];
  return kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/wav' : 'image/png';
}

async function readMediaSource(source, fallbackKind) {
  const sourceObject = source && typeof source === 'object' ? source : null;
  const imageUrl = sourceObject?.image_url?.url || sourceObject?.imageUrl;
  const rawData = sourceObject?.data || sourceObject?.base64;
  const rawMime = sourceObject?.mimeType || sourceObject?.mime || 'image/png';
  const dataUrl = sourceObject?.dataUrl || (typeof rawData === 'string' && rawData
    ? (/^data:/i.test(rawData) ? rawData : `data:${rawMime};base64,${rawData}`)
    : '');
  const value = String(sourceObject?.path || sourceObject?.url || imageUrl || dataUrl || source || '').trim();
  if (!value) throw new Error('素材来源不能为空');
  if (/^data:[^;]+;base64,/i.test(value)) {
    const match = value.match(/^data:([^;]+);base64,(.+)$/i);
    const mime = match[1];
    const kind = inferMediaKind('', fallbackKind || mime.split('/')[0]);
    return { name: sourceObject?.name || `mcp-${Date.now()}.${kind === 'video' ? 'mp4' : kind === 'audio' ? 'wav' : 'png'}`, mime, kind, dataBase64: match[2] };
  }
  let buffer;
  let name = '';
  if (/^https?:\/\//i.test(value) || value.startsWith('/files/')) {
    const remoteUrl = value.startsWith('/files/') ? `${new URL(`${API_BASE_URL}/`).origin}${value}` : value;
    const response = await fetch(remoteUrl);
    if (!response.ok) throw new Error(`下载素材失败 HTTP ${response.status}`);
    buffer = Buffer.from(await response.arrayBuffer());
    name = sourceObject?.name || path.basename(new URL(remoteUrl).pathname) || `mcp-${Date.now()}`;
  } else {
    const localPath = value.startsWith('file://') ? fileURLToPath(value) : value;
    buffer = await fs.promises.readFile(localPath);
    name = sourceObject?.name || path.basename(localPath);
  }
  const kind = inferMediaKind(name, fallbackKind);
  return { name: name || `mcp-${Date.now()}`, mime: mimeFromName(name, kind), kind, dataBase64: buffer.toString('base64') };
}

async function importMediaSources(args) {
  const sources = requireArray(args, 'sources');
  if (sources.length === 0 || sources.length > 50) throw new Error('sources 数量必须在 1 到 50 之间');
  const items = [];
  for (const source of sources) items.push(await readMediaSource(source, args.kind));
  return requestApi('/mcp/import-media', { method: 'POST', body: JSON.stringify({ items }) }, args.timeoutMs || 120000);
}

function canvasData(result) {
  return result?.data && typeof result.data === 'object' ? result.data : {};
}

function canvasImageMaterials(canvas) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : [];
  const fields = [
    ['imageUrl', false], ['imageUrls', true], ['urls', true], ['generatedImages', true], ['referenceImages', true],
  ];
  const materials = [];
  const seen = new Set();
  for (const node of nodes) {
    const data = node?.data || {};
    for (const [field, isArray] of fields) {
      const values = isArray ? (Array.isArray(data[field]) ? data[field] : []) : [data[field]];
      values.forEach((url, index) => {
        if (typeof url !== 'string' || !url.trim()) return;
        const clean = url.trim();
        const key = `${node.id}:${clean}`;
        if (seen.has(key)) return;
        seen.add(key);
        materials.push({
          kind: 'image', url: clean, name: data.fileNames?.[index] || data.fileName || path.basename(clean.split('?')[0]) || `画布图片${materials.length + 1}`,
          sourceNodeId: node.id, sourceField: field, sourceIndex: index,
        });
      });
    }
  }
  return materials;
}

function resolveCanvasImageSources(canvas, args) {
  const existing = canvasImageMaterials(canvas);
  const byUrl = new Map(existing.map((item) => [item.url, item]));
  const sourceNodeIds = new Set((Array.isArray(args.sourceNodeIds) ? args.sourceNodeIds : []).map((id) => String(id || '').trim()).filter(Boolean));
  const requested = Array.isArray(args.images) ? args.images : [];
  const reused = [];
  const missing = [];
  const seen = new Set();
  const addReused = (item) => {
    if (!item?.url || seen.has(item.url)) return;
    seen.add(item.url);
    reused.push({ ...item });
  };
  if (sourceNodeIds.size > 0) {
    for (const item of existing) if (sourceNodeIds.has(String(item.sourceNodeId))) addReused(item);
  }
  for (const source of requested) {
    const value = typeof source === 'string' ? source.trim() : String(source?.url || '').trim();
    const sourceNodeId = typeof source === 'object' ? String(source?.sourceNodeId || '').trim() : '';
    if (!value && sourceNodeId) {
      for (const item of existing) if (String(item.sourceNodeId) === sourceNodeId) addReused(item);
      continue;
    }
    if (!value) continue;
    const hit = byUrl.get(value);
    if (hit && (!sourceNodeId || String(hit.sourceNodeId) === sourceNodeId)) addReused(hit);
    else if (!seen.has(value)) {
      seen.add(value);
      missing.push(source);
    }
  }
  return { reused, missing, existingCount: existing.length };
}

async function importCanvasAwareMedia(args, kind = 'image') {
  const canvas = canvasData(await requestApi(`/canvas/${encodeURIComponent(requireString(args, 'canvasId'))}`));
  const resolved = kind === 'image' ? resolveCanvasImageSources(canvas, args) : { reused: [], missing: Array.isArray(args.sources) ? args.sources : [] };
  const imported = resolved.missing.length
    ? await importMediaSources({ ...args, sources: resolved.missing, kind })
    : { data: { items: [] } };
  const importedItems = Array.isArray(imported?.data?.items) ? imported.data.items : [];
  const items = [...resolved.reused, ...importedItems];
  const unique = [];
  const seen = new Set();
  for (const item of items) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    unique.push(item);
  }
  return { canvas, items: unique, reused: resolved.reused, imported: importedItems, missing: resolved.missing };
}

const MEDIA_KIND_ORDER = ['image', 'video', 'audio'];
const STRICT_VIDEO_TYPES = ['video', 'seedance', 'seedance-2-5', 'cd-video', 'video-gen'];
const STRICT_IMAGE_TYPES = ['image-v4', 'image'];
const MEDIA_KIND_LIMITS = { image: 30, video: 10, audio: 10 };
const MEDIA_FIELDS = {
  image: [
    ['imageUrl', false], ['imageUrls', true], ['urls', true],
    ['generatedImages', true], ['referenceImages', true],
    ['firstFrameUrl', false], ['lastFrameUrl', false],
  ],
  video: [['videoUrl', false], ['videoUrls', true]],
  audio: [['audioUrl', false], ['audioUrl_1', false], ['audioUrls', true]],
};

function mediaDisplayName(data, kind, index, url) {
  const names = Array.isArray(data?.fileNames) ? data.fileNames : [];
  return names[index] || data?.fileName || path.basename(String(url || '').split('?')[0]) || `${kind}-${index + 1}`;
}

function canvasMediaMaterials(canvas) {
  const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes : [];
  const materials = [];
  const seen = new Set();
  for (const node of nodes) {
    const data = node?.data || {};
    const addMaterial = (kind, value, field, index, name) => {
      const url = typeof value === 'string' ? value.trim() : '';
      if (!url) return;
      const key = `${node.id}\u0000${kind}\u0000${url}`;
      if (seen.has(key)) return;
      seen.add(key);
      materials.push({
        kind, url, name: name || mediaDisplayName(data, kind, index, url),
        sourceNodeId: node.id, sourceField: field, sourceIndex: index,
        nodeLabel: String(data.label || '').trim(), nodeType: node.type,
        ...(Number.isSafeInteger(data.nodeSerialId) && { nodeSerialId: data.nodeSerialId }),
        assetId: String(data.assetId || '').trim(),
        assetRole: String(data.assetRole || '').trim(),
        assetSha256: String(data.assetSha256 || '').trim(),
      });
    };
    if (node.type === 'material-set' && Array.isArray(data.materialSetItems)) {
      for (const kind of MEDIA_KIND_ORDER) {
        data.materialSetItems.filter((item) => item?.url && (item.kind || data.materialSetKind) === kind)
          .forEach((item, index) => addMaterial(kind, item.url, `materialSetItems.${kind}`, index, item.name));
      }
      continue;
    }
    for (const kind of MEDIA_KIND_ORDER) {
      for (const [field, isArray] of MEDIA_FIELDS[kind]) {
        const values = isArray
          ? (Array.isArray(data[field]) ? data[field] : [])
          : [data[field]];
        values.forEach((value, index) => addMaterial(kind, value, field, index));
      }
    }
  }
  return materials;
}

function normalizeStrictReferences(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('references 必须是非空数组');
  }
  const normalized = value.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`references[${index}] 必须是对象`);
    }
    const kind = String(raw.kind || raw.type || '').toLowerCase();
    if (!MEDIA_KIND_ORDER.includes(kind)) {
      throw new Error(`references[${index}].kind 必须是 image/video/audio`);
    }
    const sourceNodeId = String(raw.sourceNodeId || '').trim();
    const source = raw.path || raw.url || raw.source || raw.dataUrl;
    const providerRole = String(raw.providerRole || raw.mediaRole || raw.roleType || 'reference').trim();
    if (!['reference', 'first_frame', 'last_frame'].includes(providerRole)) {
      throw new Error(`references[${index}].providerRole 必须是 reference/first_frame/last_frame`);
    }
    if (providerRole !== 'reference' && kind !== 'image') {
      throw new Error(`references[${index}] 只有图像可以设置providerRole=${providerRole}`);
    }
    const assetId = String(raw.assetId || '').trim();
    if (!sourceNodeId && !source && !assetId) {
      throw new Error(`references[${index}] 需要 sourceNodeId、assetId、path 或 url`);
    }
    return {
      ...raw,
      kind,
      sourceNodeId,
      source,
      referenceKey: String(raw.referenceKey || raw.assetId || '').trim() || `reference-${index + 1}`,
      providerRole,
      assetId,
      role: String(raw.role || '').trim(),
      sha256: String(raw.sha256 || '').trim(),
      name: String(raw.name || '').trim(),
      index,
    };
  });
  for (const kind of MEDIA_KIND_ORDER) {
    const count = normalized.filter((item) => item.kind === kind).length;
    if (count > MEDIA_KIND_LIMITS[kind]) {
      throw new Error(`${kind}参考素材 ${count} 个，超过上限 ${MEDIA_KIND_LIMITS[kind]}`);
    }
  }
  const identities = new Set();
  const referenceKeys = new Set();
  for (const reference of normalized) {
    if (referenceKeys.has(reference.referenceKey)) throw new Error(`引用键重复：${reference.referenceKey}`);
    referenceKeys.add(reference.referenceKey);
    const identity = reference.assetId
      ? `${reference.kind}:asset:${reference.assetId}:${reference.sha256}`
      : reference.sourceNodeId
      ? `${reference.kind}:node:${reference.sourceNodeId}`
      : `${reference.kind}:source:${String(reference.source)}`;
    if (identities.has(identity)) throw new Error(`参考素材重复：${identity}`);
    identities.add(identity);
  }
  const images = normalized.filter((item) => item.kind === 'image');
  const firstFrame = images.find((item) => item.providerRole === 'first_frame');
  const lastFrame = images.find((item) => item.providerRole === 'last_frame');
  if (images.filter((item) => item.providerRole === 'first_frame').length > 1) {
    throw new Error('first_frame最多只能有一个');
  }
  if (images.filter((item) => item.providerRole === 'last_frame').length > 1) {
    throw new Error('last_frame最多只能有一个');
  }
  if (lastFrame && !firstFrame) throw new Error('设置last_frame时必须同时设置first_frame');
  const regularImages = images.filter((item) => item.providerRole === 'reference');
  const orderedImages = [firstFrame, lastFrame, ...regularImages].filter(Boolean);
  return [
    ...orderedImages,
    ...normalized.filter((item) => item.kind === 'video'),
    ...normalized.filter((item) => item.kind === 'audio'),
  ];
}

function mediaTokenPlan(prompt, references) {
  let index = 0;
  const expected = new Map();
  const ordered = references.map((reference) => {
    index += 1;
    const token = `@${reference.kind}${index}`;
    const item = { ...reference, token, order: index };
    expected.set(token, item);
    return item;
  });
  const tokenMatches = [...String(prompt || '').matchAll(/@(image|video|audio)(\d+)/g)]
    .map((match) => ({ token: match[0], kind: match[1], number: Number(match[2]) }));
  const malformed = String(prompt || '').match(/@(image|video|audio)(?!\d)/gi);
  if (malformed?.length) throw new Error(`提示词含无效媒体token：${[...new Set(malformed)].join(', ')}`);
  const promptTokens = new Set(tokenMatches.map((item) => item.token));
  const missing = [...expected.keys()].filter((token) => !promptTokens.has(token));
  const extra = [...promptTokens].filter((token) => !expected.has(token));
  if (missing.length || extra.length) {
    throw new Error(
      `提示词与参考素材不一一对应。缺少：${missing.join(', ') || '无'}；多余：${extra.join(', ') || '无'}`,
    );
  }
  for (const occurrence of tokenMatches) {
    const reference = expected.get(occurrence.token);
    if (!reference || reference.kind !== occurrence.kind) {
      throw new Error(`token ${occurrence.token} 与参考素材类型不匹配`);
    }
  }
  return { ordered, expected, occurrences: tokenMatches };
}

function strictPromptInput(args, references) {
  const template = typeof args.promptTemplate === 'string' ? args.promptTemplate.trim() : '';
  if (!template) {
    if (args.allowNumericPrompt !== true) {
      throw new Error(
        '严格模式要求 promptTemplate={{ref:资产ID}}。手写数字token无法证明语义正确；'
        + '仅在人工确认映射无误时显式传 allowNumericPrompt=true。',
      );
    }
    const prompt = requireString(args, 'prompt');
    return { prompt, promptTemplate: '', ...mediaTokenPlan(prompt, references) };
  }
  if (/@(image|video|audio)\d+/i.test(template)) {
    throw new Error('promptTemplate 不能包含数字媒体token，请改用 {{ref:资产ID}} 稳定占位符');
  }
  let index = 0;
  const ordered = references.map((reference) => {
    index += 1;
    return { ...reference, token: `@${reference.kind}${index}`, order: index };
  });
  const byKey = new Map(ordered.map((item) => [item.referenceKey, item]));
  const used = new Set();
  const unknown = new Set();
  const prompt = template.replace(/\{\{ref:([^{}]+)\}\}/g, (_match, rawKey) => {
    const key = String(rawKey || '').trim();
    const reference = byKey.get(key);
    if (!reference) {
      unknown.add(key);
      return _match;
    }
    used.add(key);
    return reference.token;
  });
  if (unknown.size) throw new Error(`promptTemplate 含未知资产引用：${[...unknown].join(', ')}`);
  const unused = ordered.filter((item) => !used.has(item.referenceKey));
  if (unused.length) {
    throw new Error(`以下references没有进入promptTemplate：${unused.map((item) => item.referenceKey).join(', ')}`);
  }
  const plan = mediaTokenPlan(prompt, ordered);
  return { prompt, promptTemplate: template, ...plan };
}

function isLocalMediaSource(value) {
  if (typeof value !== 'string') return true;
  const text = value.trim();
  if (!text) return false;
  return !(
    /^https?:\/\//i.test(text)
    || /^data:(image|video|audio)\//i.test(text)
    || text.startsWith('/files/')
    || text.startsWith('file://')
  );
}

function strictReferenceCandidates(canvas) {
  const materials = canvasMediaMaterials(canvas);
  const byNode = new Map();
  const byUrl = new Map();
  for (const item of materials) {
    const nodeItems = byNode.get(item.sourceNodeId) || [];
    nodeItems.push(item);
    byNode.set(item.sourceNodeId, nodeItems);
    const urlItems = byUrl.get(`${item.kind}\u0000${item.url}`) || [];
    urlItems.push(item);
    byUrl.set(`${item.kind}\u0000${item.url}`, urlItems);
  }
  return { materials, byNode, byUrl };
}

function onlySingleMediaNode(items) {
  return Array.isArray(items) && new Set(items.map((item) => `${item.kind}\u0000${item.url}`)).size === 1
    ? items[0]
    : null;
}

function resolveStrictReferenceCandidate(reference, candidates) {
  if (reference.sourceNodeId) {
    const nodeItems = candidates.byNode.get(reference.sourceNodeId);
    if (!nodeItems?.length) throw new Error(`找不到引用节点：${reference.sourceNodeId}`);
    const requested = String(reference.source || reference.url || '').trim();
    if (!onlySingleMediaNode(nodeItems) && !requested) {
      throw new Error(`节点 ${reference.sourceNodeId} 不是单素材${reference.kind}节点，无法严格引用`);
    }
    const item = nodeItems.find((item) => item.kind === reference.kind && (!requested || item.url === requested));
    if (!item) throw new Error(`节点 ${reference.sourceNodeId} 的素材类型或URL与references不一致`);
    if (reference.assetId && item.assetId && reference.assetId !== item.assetId) {
      throw new Error(`节点 ${reference.sourceNodeId} 的资产ID不一致`);
    }
    if (reference.sha256 && item.assetSha256 && reference.sha256 !== item.assetSha256) {
      throw new Error(`节点 ${reference.sourceNodeId} 的素材指纹不一致`);
    }
    if (onlySingleMediaNode(nodeItems)) return { ...item, fromCanvas: true };
    const matches = candidates.byUrl.get(`${item.kind}\u0000${item.url}`) || [];
    const single = matches.find((match) => onlySingleMediaNode(candidates.byNode.get(match.sourceNodeId))
      && (!reference.assetId || !match.assetId || reference.assetId === match.assetId)
      && (!reference.sha256 || !match.assetSha256 || reference.sha256 === match.assetSha256));
    return single ? { ...single, fromCanvas: true } : { kind: item.kind, url: item.url, name: item.name, fromCanvas: false };
  }
  if (reference.assetId) {
    const matches = candidates.materials.filter((item) => (
      item.kind === reference.kind
      && item.assetId === reference.assetId
      && (!reference.source || !/^(https?:\/\/|\/files\/|data:)/i.test(reference.source) || reference.source === item.url)
      && (!reference.sha256 || !item.assetSha256 || item.assetSha256 === reference.sha256)
    ));
    const single = matches.filter((item) => onlySingleMediaNode(candidates.byNode.get(item.sourceNodeId)));
    if (new Set(single.map((item) => item.url)).size > 1) {
      throw new Error(`资产 ${reference.assetId} 对应多个素材，请指定URL或源节点`);
    }
    if (single.length) return { ...single[0], fromCanvas: true };
  }
  const source = String(reference.source || '').trim();
  if (source && /^(https?:\/\/|\/files\/|data:)/i.test(source)) {
    const matches = candidates.byUrl.get(`${reference.kind}\u0000${source}`) || [];
    for (const match of matches) {
      if (reference.assetId && match.assetId && reference.assetId !== match.assetId) continue;
      if (reference.sha256 && match.assetSha256 && reference.sha256 !== match.assetSha256) continue;
      const nodeItem = onlySingleMediaNode(candidates.byNode.get(match.sourceNodeId));
      if (nodeItem) return { ...nodeItem, fromCanvas: true };
    }
    return {
      kind: reference.kind,
      url: source,
      name: reference.name || path.basename(source.split('?')[0]) || `${reference.kind}-${reference.index + 1}`,
      fromCanvas: false,
    };
  }
  return null;
}

async function resolveStrictReferences(args, references) {
  const canvas = canvasData(await requestApi(`/canvas/${encodeURIComponent(requireString(args, 'canvasId'))}`));
  const candidates = strictReferenceCandidates(canvas);
  const resolved = new Array(references.length);
  const pending = [];
  for (let index = 0; index < references.length; index += 1) {
    const reference = references[index];
    const candidate = resolveStrictReferenceCandidate(reference, candidates);
    if (candidate) resolved[index] = candidate;
    else {
      if (reference.sourceNodeId) throw new Error(`无法复用引用节点：${reference.sourceNodeId}`);
      if (reference.assetId && !reference.source) {
        throw new Error(`画布中未找到资产 ${reference.assetId}；请提供path或url进行首次导入`);
      }
      pending.push({ index, reference });
    }
  }
  for (const { index, reference } of pending) {
    const imported = await importMediaSources({
      canvasId: args.canvasId,
      sources: [reference.source],
      kind: reference.kind,
      timeoutMs: args.timeoutMs,
    });
    const item = imported?.data?.items?.[0];
    if (!item?.url || item.kind !== reference.kind) {
      throw new Error(`素材导入失败或类型不符：${reference.assetId || reference.source}`);
    }
    resolved[index] = { ...item, fromCanvas: false };
  }
  if (resolved.some((item) => !item)) throw new Error('参考素材解析不完整');
  if (new Set(resolved.map((item) => `${item.kind}\u0000${item.url}`)).size !== resolved.length) {
    throw new Error('多个引用指向同一素材，请在提示词中重复使用同一个引用键');
  }
  return { canvas, resolved };
}

function uploadDataForReference(item, reference) {
  const meta = {
    image: ['imageUrl', 'imageUrls'],
    video: ['videoUrl', 'videoUrls'],
    audio: ['audioUrl', 'audioUrls'],
  }[item.kind];
  const data = {
    uploadType: item.kind,
    [meta[0]]: item.url,
    [meta[1]]: [item.url],
    fileName: item.name || reference.name || path.basename(item.url),
    fileNames: [item.name || reference.name || path.basename(item.url)],
    fileSize: Number(item.size) || 0,
    fileSizes: [Number(item.size) || 0],
    mime: item.mime || '',
    mimes: [item.mime || ''],
    label: reference.label || `素材｜${reference.assetId || reference.name || path.basename(item.url)}`,
  };
  if (reference.assetId) data.assetId = reference.assetId;
  if (reference.role) data.assetRole = reference.role;
  if (reference.sha256) data.assetSha256 = reference.sha256;
  return data;
}

function commandResultArray(response) {
  const result = response?.data?.result;
  return Array.isArray(result) ? result : [];
}

async function addSingleAssetUploadNodes(args, resolved, references) {
  const missing = resolved
    .map((item, index) => ({ item, reference: references[index], index }))
    .filter(({ item }) => !item.sourceNodeId);
  for (let offset = 0; offset < missing.length; offset += 40) {
    const chunk = missing.slice(offset, offset + 40);
    const response = await enqueueCanvasCommands(
      args,
      chunk.map(({ item, reference }) => ({
        action: 'add_node',
        type: 'upload',
        data: uploadDataForReference(item, reference),
      })),
      300000,
    );
    const results = commandResultArray(response);
    if (results.length !== chunk.length || results.some((item) => !item?.ok || !item?.data?.nodeId)) {
      throw new Error('创建独立素材节点失败，未继续提交视频任务');
    }
    chunk.forEach(({ item }, index) => {
      item.sourceNodeId = results[index].data.nodeId;
      item.fromCanvas = false;
    });
  }
  return resolved;
}

function strictMaterialOrderKey(item) {
  const field = item.sourceField || `${item.kind}Url`;
  return `slot:${item.kind}:${item.sourceNodeId}:${field}:${item.sourceIndex ?? 0}`;
}

function strictMaterialOrder(resolved) {
  return resolved.map(strictMaterialOrderKey);
}

function buildStrictPromptMentions(prompt, ordered) {
  const promptMentions = [];
  for (const item of ordered) {
    const regex = new RegExp(`${item.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'g');
    for (const match of prompt.matchAll(regex)) {
      promptMentions.push({
        id: `strict:${item.token}:${match.index}`,
        kind: item.kind,
        materialKey: `${item.kind}:${item.url}`,
        url: item.url,
        label: item.name || item.assetId || item.token,
        sourceNodeId: item.sourceNodeId,
        sourceField: item.sourceField || `${item.kind}Url`,
        sourceIndex: item.sourceIndex ?? 0,
        token: item.token,
        start: match.index,
        end: match.index + item.token.length,
      });
    }
  }
  return promptMentions.sort((a, b) => a.start - b.start);
}

function strictAssetReferencePlan(ordered) {
  return ordered.map((item) => ({
    token: item.token,
    kind: item.kind,
    providerRole: item.providerRole,
    materialOrderKey: strictMaterialOrderKey(item),
    assetId: item.assetId || '',
    role: item.role || '',
    sourceNodeId: item.sourceNodeId,
    url: item.url,
    sha256: item.sha256 || '',
  }));
}

async function strictVerifyReferenceWorkflow(args, targetNodeId, prompt, plan, mediaLabel, savedRevision) {
  const query = savedRevision === undefined ? '' : `?minRevision=${savedRevision}`;
  const canvas = canvasData(await requestApi(`/canvas/${encodeURIComponent(requireString(args, 'canvasId'))}${query}`));
  if (savedRevision !== undefined && (!Number.isSafeInteger(canvas.revision) || canvas.revision < savedRevision)) {
    throw new Error(`严格引用校验失败：后端未返回已保存版本 ${savedRevision}`);
  }
  const targetNode = (canvas.nodes || []).find((node) => node.id === targetNodeId);
  if (!targetNode) throw new Error(`严格引用校验失败：${mediaLabel}节点不存在`);
  if (String(targetNode.data?.prompt || '') !== prompt) {
    throw new Error(`严格引用校验失败：${mediaLabel}节点提示词与提交内容不一致`);
  }
  const media = canvasMediaMaterials(canvas);
  const mediaSourceIds = new Set(media.map((item) => item.sourceNodeId));
  const edges = (canvas.edges || []).filter((edge) => edge.target === targetNodeId
    && (!args.targetNodeId || mediaSourceIds.has(edge.source)));
  const sourceIds = new Set(edges.map((edge) => edge.source));
  const expectedIds = new Set(plan.ordered.map((item) => item.sourceNodeId));
  if (edges.length !== plan.ordered.length || sourceIds.size !== expectedIds.size || [...sourceIds].some((id) => !expectedIds.has(id))) {
    throw new Error(`严格引用校验失败：${mediaLabel}节点的上游素材节点数量不一致`);
  }
  const actual = media.filter((item) => sourceIds.has(item.sourceNodeId));
  const expectedKeys = plan.ordered.map((item) => `${strictMaterialOrderKey(item)}\u0000${item.url}`).sort();
  const actualKeys = actual.map((item) => `${strictMaterialOrderKey(item)}\u0000${item.url}`).sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    throw new Error(`严格引用校验失败：${mediaLabel}节点的上游媒体与references不一一对应`);
  }
  const mentions = Array.isArray(targetNode.data?.promptMentions) ? targetNode.data.promptMentions : [];
  const expectedMentions = buildStrictPromptMentions(prompt, plan.ordered);
  const mentionsByPosition = new Map(mentions.map((item) => [item?.start, item]));
  const mentionFields = ['token', 'end', 'kind', 'materialKey', 'url', 'sourceNodeId', 'sourceField', 'sourceIndex'];
  if (mentions.length !== expectedMentions.length || expectedMentions.some((expected) => {
    const actualMention = mentionsByPosition.get(expected.start);
    return !actualMention || mentionFields.some((key) => actualMention[key] !== expected[key]);
  })) {
    throw new Error(`严格引用校验失败：${mediaLabel}节点的promptMentions存在缺失、错绑或偏移异常`);
  }
  const order = targetNode.data?.materialOrder;
  if (JSON.stringify(order) !== JSON.stringify(strictMaterialOrder(plan.ordered))) {
    throw new Error(`严格引用校验失败：${mediaLabel}节点的materialOrder与素材计划不一致`);
  }
  const assetPlan = targetNode.data?.assetReferencePlan;
  const expectedPlan = strictAssetReferencePlan(plan.ordered);
  if (!Array.isArray(assetPlan) || assetPlan.length !== expectedPlan.length || expectedPlan.some((item, index) => (
    Object.entries(item).some(([key, value]) => assetPlan[index]?.[key] !== value)
  ))) throw new Error(`严格引用校验失败：${mediaLabel}节点的assetReferencePlan与实际引用不一致`);
  const firstFrame = plan.ordered.find((item) => item.providerRole === 'first_frame');
  const lastFrame = plan.ordered.find((item) => item.providerRole === 'last_frame');
  if (firstFrame || lastFrame) {
    const expectedMode = firstFrame && lastFrame ? 'firstlast' : 'first';
    if (targetNode.data?.frameMode !== expectedMode) {
      throw new Error(`严格引用校验失败：${mediaLabel}节点frameMode应为${expectedMode}`);
    }
    if (firstFrame && order[0] !== strictMaterialOrderKey(firstFrame)) {
      throw new Error('严格引用校验失败：first_frame不是第一张图像');
    }
    if (lastFrame && order[1] !== strictMaterialOrderKey(lastFrame)) {
      throw new Error('严格引用校验失败：last_frame不是第二张图像');
    }
  }
  return {
    verified: true,
    targetNodeId,
    sourceNodeIds: [...sourceIds],
    media: actual,
    promptMentions: mentions,
    audit: { occurrences: expectedMentions.length, bound: mentions.length },
    label: targetNode.data?.label,
    position: targetNode.position,
    ...(mediaLabel === '图像' && { aspectRatio: targetNode.data?.aspectRatio }),
  };
}

function strictIncomingEdges(ordered) {
  return ordered.map((item, index) => ({
    source: item.sourceNodeId,
    type: 'default',
    data: { strictReferenceToken: item.token, strictReferenceOrder: index + 1 },
  }));
}

function strictResolvedPlan(tokenPlan, resolved) {
  return tokenPlan.ordered.map((reference, index) => {
    const item = resolved[index];
    return {
      ...reference,
      ...item,
      assetId: reference.assetId || item.assetId,
      sha256: reference.sha256 || item.assetSha256,
    };
  });
}

function strictReferenceTarget(args, canvas, resolved, supportedTypes) {
  if (!args.targetNodeId) return null;
  const target = (canvas.nodes || []).find((node) => node.id === args.targetNodeId);
  if (!target || !supportedTypes.includes(target.type)) throw new Error('目标节点不存在或不支持此严格引用工具');
  if (['submitting', 'polling', 'running', 'loading', 'generating'].includes(target.data?.status)) {
    throw new Error('目标节点正在生成，请等当前任务结束后再更新素材');
  }
  const incoming = (canvas.edges || []).filter((edge) => edge.target === target.id);
  const mediaSources = new Set(canvasMediaMaterials(canvas).map((item) => item.sourceNodeId));
  const selected = new Set(resolved.map((item) => item.sourceNodeId).filter(Boolean));
  if (selected.has(target.id)) throw new Error('目标节点不能引用自己的素材');
  const kept = new Set();
  const removeEdgeIds = [];
  for (const edge of incoming) {
    if (!mediaSources.has(edge.source)) continue;
    if (selected.has(edge.source) && !kept.has(edge.source)) kept.add(edge.source);
    else removeEdgeIds.push(edge.id);
  }
  if (removeEdgeIds.length && args.replaceMaterialEdges !== true) {
    throw new Error('目标已有本次未使用的素材线。请将要保留的素材列入完整引用计划，或明确确认替换旧素材线');
  }
  return { target, incoming, kept, removeEdgeIds };
}

function strictReferenceCommand(type, args, targetState, ordered, data) {
  const incomingEdges = strictIncomingEdges(ordered);
  if (!targetState) return { action: 'add_node', type, at: args.at, incomingEdges, data };
  const { target, incoming, kept, removeEdgeIds } = targetState;
  const excluded = target.data?.excludedMaterialIds;
  if (Array.isArray(excluded)) {
    data.excludedMaterialIds = excluded.filter((id) => typeof id !== 'string'
      || !ordered.some((item) => id.startsWith(`${item.sourceNodeId}::`)));
  }
  const expectedData = Object.fromEntries([...Object.keys(data), 'status', 'taskId'].map((key) => [key, target.data?.[key] ?? null]));
  return {
    action: 'update_node_data', nodeId: target.id, expectedData, data,
    expectedIncomingEdges: incoming.map(({ id, source, sourceHandle, targetHandle }) => ({ id, source, sourceHandle, targetHandle })),
    incomingEdges: incomingEdges.filter((edge) => !kept.has(edge.source)),
    removeEdgeIds,
    confirm: args.replaceMaterialEdges === true,
  };
}

async function verifyStrictReferenceSave(args, result, prompt, plan, mediaLabel) {
  const { nodeId, canvasSave } = result.data;
  if (canvasSave?.status === 'saved') {
    if (canvasSave.canvasId !== args.canvasId || !Number.isSafeInteger(canvasSave.revision) || canvasSave.revision < 0) {
      throw new Error('严格引用校验失败：保存回执的画布或版本不匹配');
    }
    return strictVerifyReferenceWorkflow(args, nodeId, prompt, plan, mediaLabel, canvasSave.revision);
  }
  if (canvasSave) throw new Error('严格引用校验失败：画布保存未确认');

  // Older integrations may omit the receipt. Check immediately, then wait only on a failed read.
  let lastError;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (attempt > 0) await sleep(400);
    try {
      return await strictVerifyReferenceWorkflow(args, nodeId, prompt, plan, mediaLabel);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function prepareStrictVideo(args) {
  const references = normalizeStrictReferences(args.references);
  const tokenPlan = strictPromptInput(args, references);
  const prompt = tokenPlan.prompt;
  const { canvas, resolved } = await resolveStrictReferences(args, tokenPlan.ordered);
  const targetState = strictReferenceTarget(args, canvas, resolved, STRICT_VIDEO_TYPES);
  await addSingleAssetUploadNodes(args, resolved, tokenPlan.ordered);
  const ordered = strictResolvedPlan(tokenPlan, resolved);
  const finishPlan = mediaTokenPlan(prompt, ordered);
  const promptMentions = buildStrictPromptMentions(prompt, ordered);
  const materialOrder = strictMaterialOrder(ordered);
  const firstFrame = ordered.find((item) => item.providerRole === 'first_frame');
  const lastFrame = ordered.find((item) => item.providerRole === 'last_frame');
  const requestedFrameMode = firstFrame
    ? (lastFrame ? 'firstlast' : 'first')
    : String(args.frameMode || '').trim();
  const videoType = STRICT_VIDEO_TYPES.includes(args.videoNodeType)
    ? args.videoNodeType
    : 'seedance-2-5';
  const addVideo = await enqueueCanvasCommands(args, [strictReferenceCommand(videoType, args, targetState, ordered, {
      ...((args.label || !targetState) && { label: args.label || '视频｜严格素材引用' }),
      strictReferences: true,
      prompt,
      promptMentions,
      materialOrder,
      ...(requestedFrameMode ? {
        frameMode: requestedFrameMode,
        jimengFrameMode: requestedFrameMode,
      } : {}),
      ...(args.duration !== undefined ? { duration: Number(args.duration) } : {}),
      ...(args.resolution ? { resolution: String(args.resolution) } : {}),
      ...(args.ratio || args.aspect_ratio ? { ratio: String(args.ratio || args.aspect_ratio) } : {}),
      ...(args.generateAudio !== undefined ? { generateAudio: args.generateAudio !== false } : {}),
      providerParams: {
        ...targetState?.target.data?.providerParams,
        ...(args.providerParams && typeof args.providerParams === 'object' ? args.providerParams : {}),
        ...(requestedFrameMode ? { frameMode: requestedFrameMode } : {}),
      },
      assetReferencePlan: strictAssetReferencePlan(ordered),
  })], 300000);
  const videoResult = commandResultArray(addVideo)[0];
  if (!videoResult?.ok || !videoResult?.data?.nodeId) {
    throw new Error(videoResult?.message || '写入视频节点失败');
  }
  const videoNodeId = videoResult.data.nodeId;
  const verification = await verifyStrictReferenceSave(args, videoResult, prompt, { ...finishPlan, ordered }, '视频');
  if (args.autoRun !== false && !targetState) {
    await enqueueCanvasCommands(args, [{ action: 'run_node', nodeId: videoNodeId }], 300000);
  }
  return {
    success: true,
    strictReferences: true,
    videoNodeId,
    prompt,
    promptTemplate: tokenPlan.promptTemplate || null,
    references: ordered.map((item) => ({
      token: item.token,
      kind: item.kind,
      providerRole: item.providerRole,
      assetId: item.assetId || '',
      role: item.role || '',
      sourceNodeId: item.sourceNodeId,
      url: item.url,
      name: item.name || '',
      sha256: item.sha256 || '',
    })),
    promptMentions,
    materialOrder,
    verification,
    ...((args.autoRun === false || targetState) && { submissionStatus: 'pending' }),
    canvasId: args.canvasId,
  };
}

function preparedImageSource({ providerId, model }) {
  if (providerId === 'doubao-image-cli' && model !== 'seedream-55') throw new Error('豆包 CLI 技能来源需要 model 为 seedream-55。');
  if (providerId === 'antigravity-image-cli') {
    return { imageV4ProviderId: providerId, providerId, providerModel: 'Nano Banana 2', providerSource: 'antigravity-cli' };
  }
  if (!model || !['volcengine', 'doubao-image-cli'].includes(providerId)) return null;
  return {
    imageV4ProviderId: providerId, providerId, providerModel: model,
    providerSource: providerId === 'volcengine' ? 'volcengine' : 'doubao-cli',
  };
}

async function prepareStrictImage(args, imageSource) {
  const references = normalizeStrictReferences(args.references);
  if (references.some((item) => item.kind !== 'image')) throw new Error('图像生成的严格参考素材必须是图片');
  const maxReferences = Math.max(1, Math.min(Number(args.maxReferences) || 7, 30));
  if (references.length > maxReferences) {
    throw new Error(`图像严格引用 ${references.length} 个，超过 maxReferences=${maxReferences}`);
  }
  if (references.some((item) => item.providerRole !== 'reference')) {
    throw new Error('图像生成 references 只能使用 providerRole=reference');
  }
  const tokenPlan = strictPromptInput(args, references);
  const prompt = tokenPlan.prompt;
  const { canvas, resolved } = await resolveStrictReferences(args, tokenPlan.ordered);
  const targetState = strictReferenceTarget(args, canvas, resolved, STRICT_IMAGE_TYPES);
  await addSingleAssetUploadNodes(args, resolved, tokenPlan.ordered);
  const ordered = strictResolvedPlan(tokenPlan, resolved);
  const finishPlan = mediaTokenPlan(prompt, ordered);
  const promptMentions = buildStrictPromptMentions(prompt, ordered);
  const materialOrder = strictMaterialOrder(ordered);
  const imageType = STRICT_IMAGE_TYPES.includes(args.imageNodeType) ? args.imageNodeType : 'image-v4';
  const requestedSize = String(args.sizeLevel || '').toUpperCase();
  const sizeLevel = ['1K', '2K', '4K'].includes(requestedSize) ? requestedSize
    : targetState ? targetState.target.data?.sizeLevel : '2K';
  const addImage = await enqueueCanvasCommands(args, [strictReferenceCommand(imageType, args, targetState, ordered, {
      ...((args.label || !targetState) && { label: args.label || '图像｜高清锚点修复' }),
      strictReferences: true,
      prompt,
      promptMentions,
      materialOrder,
      imageV4Mode: 'reference-image',
      ...(targetState && { referenceImages: [] }),
      ...(sizeLevel && { sizeLevel }),
      ...imageSource,
      ...(args.aspectRatio ? { aspectRatio: args.aspectRatio } : {}),
      assetReferencePlan: strictAssetReferencePlan(ordered),
  })], 300000);
  const imageResult = commandResultArray(addImage)[0];
  if (!imageResult?.ok || !imageResult?.data?.nodeId) throw new Error(imageResult?.message || '写入图像节点失败');
  const imageNodeId = imageResult.data.nodeId;
  const verification = await verifyStrictReferenceSave(args, imageResult, prompt, { ...finishPlan, ordered }, '图像');
  if (args.autoRun !== false && !targetState) {
    await enqueueCanvasCommands(args, [{ action: 'run_node', nodeId: imageNodeId }], 300000);
  }
  return {
    success: true,
    strictReferences: true,
    imageNodeId,
    prompt,
    promptTemplate: tokenPlan.promptTemplate || null,
    references: ordered.map((item) => ({
      token: item.token,
      kind: item.kind,
      providerRole: item.providerRole,
      assetId: item.assetId || '',
      role: item.role || '',
      sourceNodeId: item.sourceNodeId,
      url: item.url,
      name: item.name || '',
      sha256: item.sha256 || '',
    })),
    promptMentions,
    materialOrder,
    verification,
    ...((args.autoRun === false || targetState) && { submissionStatus: 'pending' }),
    canvasId: args.canvasId,
    sizeLevel,
    aspectRatio: verification.aspectRatio,
  };
}

function nodeText(node) {
  const data = node?.data || {};
  return [data.label, data.prompt, data.text, data.content, data.outputText, data.lastPrompt]
    .filter((value) => typeof value === 'string')
    .join('\n');
}

function resolveBindingNode(nodes, selector) {
  const name = String(selector ?? '').trim();
  const exact = nodes.find((node) => node.id === name);
  if (exact) return exact;
  const serial = /^(?:节点\s*|[#g]\s*)?(\d+)$/i.exec(name)?.[1];
  const matches = serial ? nodes.filter((node) => Number(node.data?.nodeSerialId) === Number(serial)) : [];
  if (matches.length === 1) return matches[0];
  if (matches.length) throw new Error(`节点编号 ${name} 有歧义，请使用具体节点 ID`);
  throw new Error(`找不到节点 ${name}`);
}

async function bindCanvasMaterials(args) {
  const canvasId = requireString(args, 'canvasId');
  const endpoint = `/canvas/${encodeURIComponent(canvasId)}`;
  const canvas = canvasData(await requestApi(endpoint));
  const nodes = canvas.nodes || [];
  const target = resolveBindingNode(nodes, requireString(args, 'targetNodeId'));
  const currentPrompt = String(target.data?.prompt ?? '');
  if (args.expectedPrompt !== undefined && args.expectedPrompt !== currentPrompt) {
    throw new Error('目标节点提示词已变化。请核对最新提示词后重新绑定。');
  }
  const image = STRICT_IMAGE_TYPES.includes(target.type);
  if (!image && !STRICT_VIDEO_TYPES.includes(target.type)) throw new Error('目标节点必须是支持素材引用的图像或视频节点');
  if (['submitting', 'polling', 'running', 'loading', 'generating'].includes(target.data?.status)) {
    throw new Error('目标节点正在生成，请等当前任务结束后再连接素材');
  }
  const requested = [
    ...(Array.isArray(args.sourceNodeIds) ? args.sourceNodeIds.map((sourceNodeId, index) => ({ sourceNodeId, referenceKey: `source-${index + 1}` })) : []),
    ...(Array.isArray(args.references) ? args.references : []),
  ];
  if (!requested.length || requested.length > 50) throw new Error('请指定 1 到 50 项素材');
  if (args.promptTemplate !== undefined && (typeof args.promptTemplate !== 'string' || /@(image|video|audio)\d+/i.test(args.promptTemplate))) {
    throw new Error('新提示词请使用 {{ref:引用键}} 指定素材');
  }
  const media = canvasMediaMaterials(canvas);
  const keys = new Set();
  const unresolved = new Map();
  const normalizeFileName = (value) => String(value ?? '').trim().normalize('NFKC').toLowerCase();
  const selectNamedMaterial = (candidates, name, key) => {
    const wanted = normalizeFileName(name);
    const matches = candidates.filter((item) => normalizeFileName(item.name) === wanted);
    if (!matches.length) throw new Error(`找不到文件「${name}」，请核对素材节点和完整文件名`);
    if (matches.length > 1) throw new Error(`文件「${name}」有多个候选，请为引用 ${key} 指定准确 URL`);
    const [item] = matches;
    return { nodeId: item.sourceNodeId, kind: item.kind, url: item.url, referenceKey: key };
  };
  const refs = requested.map((reference) => {
    const key = typeof reference?.referenceKey === 'string' ? reference.referenceKey.trim() : '';
    if (!key || /[{}\s]/.test(key) || keys.has(key)) throw new Error('引用键必须唯一且不能包含空格或大括号');
    keys.add(key);
    const { sourceNodeId, kind, url, name } = reference;
    if (kind && (!MEDIA_KIND_ORDER.includes(kind) || (image && kind !== 'image'))) throw new Error(`目标节点不支持 ${kind} 素材`);
    if (url !== undefined && (typeof url !== 'string' || !url.trim())) throw new Error(`引用 ${key} 的素材地址无效`);
    if (name !== undefined && typeof name !== 'string') throw new Error(`引用 ${key} 的文件名无效`);
    const compatible = (item) => (!kind || item.kind === kind) && (!image || item.kind === 'image');
    if (sourceNodeId) {
      const node = resolveBindingNode(nodes, sourceNodeId);
      if (node.id === target.id) throw new Error('不能把目标节点连接到自身');
      const candidates = media.filter((item) => item.sourceNodeId === node.id && compatible(item));
      if (name !== undefined && url === undefined) return selectNamedMaterial(candidates, name, key);
      if (!candidates.length) {
        throw new Error(`素材 ${key} 与节点 ${sourceNodeId} 的输出不匹配`);
      }
      return { nodeId: node.id, kind, url, referenceKey: key };
    }
    if (name !== undefined && url === undefined) {
      return selectNamedMaterial(media.filter((item) => item.sourceNodeId !== target.id && compatible(item)), name, key);
    }
    if (!kind || !url) throw new Error(`引用 ${key} 缺少素材节点或素材地址`);
    const matches = media.filter((item) => item.kind === kind && item.url === url && item.sourceNodeId !== target.id);
    const linked = new Set((canvas.edges || []).filter((edge) => edge.target === target.id).map((edge) => edge.source));
    const existing = matches.find((item) => linked.has(item.sourceNodeId)) || matches[0];
    if (existing) return { nodeId: existing.sourceNodeId, kind, url, referenceKey: key };
    if (!/^\/files\/(input|output)\/[^/?#]+$/.test(url)) throw new Error(`请先将素材 ${key} 上传到当前画布`);
    const identity = `${kind}:${url}`;
    if (!unresolved.has(identity)) unresolved.set(identity, { kind, url, name });
    return { kind, url, referenceKey: key };
  });
  if (unresolved.size) {
    const items = [...unresolved.values()];
    await addSingleAssetUploadNodes({ ...args, wait: true }, items, items);
    for (const ref of refs) ref.nodeId ||= unresolved.get(`${ref.kind}:${ref.url}`)?.sourceNodeId;
  }
  const response = await enqueueCanvasCommands({ ...args, wait: true }, [{
    action: 'bind_materials', nodeId: target.id, sources: refs, promptTemplate: args.promptTemplate,
    ...((args.promptTemplate !== undefined || args.expectedPrompt !== undefined) && { expectedPrompt: currentPrompt }),
  }], 300000);
  const result = commandResultArray(response)[0];
  if (!result?.ok) throw new Error(result?.message || '素材绑定未确认，请查询原命令。');
  const { canvasSave, prompt, promptMentions, materialOrder, assetReferencePlan, excludedMaterialIds, sourceNodeIds } = result.data || {};
  if (canvasSave?.status !== 'saved' || canvasSave.canvasId !== canvasId || !Number.isSafeInteger(canvasSave.revision)) {
    throw new Error('素材绑定保存未确认，请检查目标节点后再重试');
  }
  const saved = canvasData(await requestApi(`${endpoint}?minRevision=${canvasSave.revision}`));
  const savedData = saved.nodes?.find((node) => node.id === target.id)?.data;
  const linked = new Set((saved.edges || []).filter((edge) => edge.target === target.id).map((edge) => edge.source));
  const mentionFields = ['token', 'start', 'end', 'kind', 'materialKey', 'url', 'sourceNodeId', 'sourceField', 'sourceIndex'];
  if (!Number.isSafeInteger(saved.revision) || saved.revision < canvasSave.revision || !savedData || savedData.prompt !== prompt
    || !Array.isArray(savedData.promptMentions) || savedData.promptMentions.length !== promptMentions.length
    || promptMentions.some((mention, index) => mentionFields.some((field) => mention[field] !== savedData.promptMentions[index]?.[field]))
    || JSON.stringify(savedData.materialOrder) !== JSON.stringify(materialOrder)
    || JSON.stringify(savedData.assetReferencePlan) !== JSON.stringify(assetReferencePlan)
    || !Array.isArray(excludedMaterialIds) || JSON.stringify(savedData.excludedMaterialIds) !== JSON.stringify(excludedMaterialIds)
    || !sourceNodeIds.every((id) => linked.has(id))) {
    throw new Error('保存后读回的素材连线或引用发生变化，请核对目标节点');
  }
  return { targetNodeId: target.id, targetNodeSerialId: target.data?.nodeSerialId, sourceNodeIds, prompt, promptMentions,
    canvasSave, verified: true, submissionStatus: 'pending',
    audit: { occurrences: promptMentions.length, bound: promptMentions.length } };
}

function nodeOutputs(node) {
  const data = node?.data || {};
  const fields = [
    ['image', 'imageUrl'], ['image', 'imageUrls'], ['image', 'urls'], ['image', 'generatedImages'],
    ['image', 'firstFrameUrl'], ['image', 'lastFrameUrl'],
    ['video', 'videoUrl'], ['video', 'videoUrls'], ['audio', 'audioUrl'], ['audio', 'audioUrls'],
  ];
  const items = [];
  const seen = new Set();
  for (const [kind, field] of fields) {
    const values = Array.isArray(data[field]) ? data[field] : [data[field]];
    values.forEach((url) => {
      if (typeof url !== 'string' || !url.trim() || seen.has(url)) return;
      seen.add(url);
      items.push({ kind, url, field });
    });
  }
  return items;
}

function upstreamImageMaterials(canvas, nodeId) {
  const nodes = Array.isArray(canvas.nodes) ? canvas.nodes : [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = Array.isArray(canvas.edges) ? canvas.edges : [];
  const sourceIds = edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source);
  const orderedSources = Array.from(new Set(sourceIds));
  const targetData = byId.get(nodeId)?.data;
  const excludedIds = new Set(Array.isArray(targetData?.excludedMaterialIds) ? targetData.excludedMaterialIds : []);
  const materials = [];
  const seen = new Set();
  for (const sourceId of orderedSources) {
    const source = byId.get(sourceId);
    if (!source) continue;
    const data = source.data || {};
    const values = [];
    if (typeof data.imageUrl === 'string') values.push({ url: data.imageUrl, field: 'imageUrl', index: 0 });
    for (const field of ['imageUrls', 'urls', 'generatedImages', 'referenceImages']) {
      if (!Array.isArray(data[field])) continue;
      data[field].forEach((url, index) => values.push({ url, field, index }));
    }
    values.forEach(({ url, field, index }) => {
      if (typeof url !== 'string' || !url.trim() || seen.has(url) || excludedIds.has(`${sourceId}::image:${url.trim()}`)) return;
      seen.add(url);
      materials.push({ url, sourceNodeId: sourceId, sourceField: field, sourceIndex: index });
    });
  }
  const savedOrder = Array.isArray(targetData?.materialOrder) ? targetData.materialOrder : [];
  if (!savedOrder.length) return materials;
  const byKey = new Map(materials.flatMap((item) => [
    [strictMaterialOrderKey({ ...item, kind: 'image' }), item],
    [`${item.sourceNodeId}::image:${item.url}`, item],
  ]));
  const ordered = new Set();
  for (const key of savedOrder) {
    let material = byKey.get(key);
    const sourceId = typeof key === 'string' ? key.match(/^(.+?)::image:/)?.[1] : null;
    if (!material && sourceId) {
      const candidates = materials.filter((item) => item.sourceNodeId === sourceId);
      const legacyKeys = savedOrder.filter((item) => typeof item === 'string' && item.startsWith(`${sourceId}::image:`));
      if (candidates.length === 1 && legacyKeys.length === 1) [material] = candidates;
    }
    if (material) ordered.add(material);
  }
  return [...ordered, ...materials.filter((item) => !ordered.has(item))];
}

// @素材 token 必须按完整编号匹配：'@image10'.includes('@image1') 为 true，
// 直接用 includes / indexOf 会把 @image1 误判为已存在（该补的引用漏掉），
// 也会把 @image1 的引用范围定位到 @image10 上（chip 显示不全）。
function mentionTokenPattern(token) {
  const escaped = String(token || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escaped}(?!\\d)`, 'g');
}

function findMentionTokenIndex(text, token) {
  if (!text || !token) return -1;
  const match = mentionTokenPattern(token).exec(text);
  return match ? match.index : -1;
}

function hasMentionToken(text, token) {
  return findMentionTokenIndex(text, token) >= 0;
}

function buildMentionUpdate(canvas, nodeId, promptValue, mentionIndexes) {
  const node = (canvas.nodes || []).find((item) => item.id === nodeId);
  if (!node) throw new Error(`未找到节点：${nodeId}`);
  const materials = upstreamImageMaterials(canvas, nodeId);
  if (materials.length === 0) throw new Error('目标节点没有可引用的上游图片');
  const indexes = Array.isArray(mentionIndexes) && mentionIndexes.length > 0
    ? Array.from(new Set(mentionIndexes.map(Number).filter((value) => value >= 1 && value <= materials.length)))
    : materials.map((_item, index) => index + 1);
  let prompt = String(promptValue ?? node.data?.prompt ?? node.data?.text ?? '').trim();
  if (!prompt) throw new Error('提示词不能为空');
  const missing = indexes.map((index) => `@image${index}`).filter((token) => !hasMentionToken(prompt, token));
  if (missing.length) prompt = `${prompt} ${missing.join(' ')}`.trim();
  const imageMentions = indexes.map((index) => {
    const token = `@image${index}`;
    const material = materials[index - 1];
    return {
      kind: 'image',
      materialKey: `image:${material.url}`,
      url: material.url,
      label: `图片${index}`,
      sourceNodeId: material.sourceNodeId,
      sourceField: material.sourceField,
      sourceIndex: material.sourceIndex,
      token,
    };
  });
  const otherMentions = new Map(
    (Array.isArray(node.data?.promptMentions) ? node.data.promptMentions : [])
      .filter((mention) => mention?.kind !== 'image' && /^@(?:video|audio)\d+$/.test(mention?.token || ''))
      .map((mention) => [mention.token, mention]),
  );
  const promptMentions = [...imageMentions, ...otherMentions.values()].flatMap((mention) => (
    Array.from(prompt.matchAll(new RegExp(mentionTokenPattern(mention.token).source, 'g')), (match) => ({
      ...mention,
      id: `mcp:${nodeId}:${mention.token}:${match.index}`,
      start: match.index,
      end: match.index + mention.token.length,
    }))
  )).sort((a, b) => a.start - b.start);
  return { prompt, promptMentions, indexes };
}

function workflowValidation(canvas) {
  const nodes = Array.isArray(canvas.nodes) ? canvas.nodes : [];
  const edges = Array.isArray(canvas.edges) ? canvas.edges : [];
  const media = canvasMediaMaterials(canvas);
  const ids = new Set(nodes.map((node) => node.id));
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const upstreamMediaOf = (target, imagesOnly = false) => {
    const bySource = new Map();
    for (const edge of edges.filter((item) => item.target === target.id)) {
      const handles = bySource.get(edge.source) || new Set();
      handles.add(edge.sourceHandle || null);
      bySource.set(edge.source, handles);
    }
    const excluded = new Set(Array.isArray(target.data?.excludedMaterialIds) ? target.data.excludedMaterialIds : []);
    return media.filter((item) => {
      const handles = bySource.get(item.sourceNodeId);
      if (!handles || (imagesOnly && item.kind !== 'image')) return false;
      const source = nodeById.get(item.sourceNodeId);
      const sourceData = source?.data || {};
      if (source?.type === 'image-v4') {
        const primary = sourceData.imageUrl || media.find((entry) => entry.sourceNodeId === source.id && entry.kind === 'image')?.url;
        if (item.kind !== 'image' || item.url !== primary) return false;
      }
      const framePorts = Object.hasOwn(sourceData, 'firstFrameUrl') && Object.hasOwn(sourceData, 'lastFrameUrl');
      if (framePorts && !['firstFrameUrl', 'lastFrameUrl'].includes(item.sourceField)) return false;
      const port = { firstFrameUrl: 'first', lastFrameUrl: 'last', audioUrl: 'audio-0', audioUrl_1: 'audio-1' }[item.sourceField];
      const pairedAudio = Object.hasOwn(sourceData, 'audioUrl') && Object.hasOwn(sourceData, 'audioUrl_1');
      if (port && (framePorts || pairedAudio)) {
        const opposite = { first: 'last', last: 'first', 'audio-0': 'audio-1', 'audio-1': 'audio-0' }[port];
        if (!handles.has(port) && !(handles.has(null) && !handles.has(opposite))) return false;
      }
      const slotId = source?.type === 'material-set'
        ? `${item.sourceNodeId}::material-set:${item.sourceNodeId}:${item.kind}:${item.sourceIndex}`
        : `${item.sourceNodeId}::${item.kind}:${item.url}`;
      return !excluded.has(slotId);
    });
  };
  const errors = [];
  const warnings = [];
  edges.forEach((edge) => {
    if (!ids.has(edge.source) || !ids.has(edge.target)) errors.push(`连线 ${edge.id || '(无 ID)'} 引用了不存在的节点`);
  });
  const videoTypes = new Set(['video', 'seedance', 'seedance-2-5', 'cd-video', 'video-gen']);
  const imageTypes = new Set(['image', 'image-v4']);
  nodes.forEach((node) => {
    const data = node.data || {};
    if ((videoTypes.has(node.type) || imageTypes.has(node.type)) && !String(data.prompt || data.text || '').trim()) {
      warnings.push(`节点 ${node.id} 缺少提示词`);
    }
    if (videoTypes.has(node.type) && upstreamImageMaterials(canvas, node.id).length === 0) {
      warnings.push(`视频节点 ${node.id} 没有上游图片；如果本次任务只使用视频/音频参考，可忽略此项`);
    }
    if (videoTypes.has(node.type)) {
      const upstreamMedia = upstreamMediaOf(node);
      const mentions = Array.isArray(data.promptMentions) ? data.promptMentions : [];
      const mentioned = new Set(mentions.map((item) => `${item.kind}\u0000${item.url}`));
      const actual = new Set(upstreamMedia.map((item) => `${item.kind}\u0000${item.url}`));
      const unmentioned = [...actual].filter((item) => !mentioned.has(item));
      for (const [kind, field] of [['image', 'localRefImages'], ['video', 'localRefVideos'], ['audio', 'localRefAudios']]) {
        for (const url of Array.isArray(data[field]) ? data[field] : []) {
          if (typeof url === 'string' && url.trim()) actual.add(`${kind}\u0000${url}`);
        }
      }
      const dangling = [...mentioned].filter((item) => !actual.has(item));
      if (unmentioned.length) {
        const message = `视频节点 ${node.id} 有未被promptMentions引用的上游素材：${unmentioned.join(', ')}`;
        if (data.strictReferences) errors.push(message);
        else warnings.push(message);
      }
      if (dangling.length) {
        const message = `视频节点 ${node.id} 的promptMentions引用了不存在的素材：${dangling.join(', ')}`;
        if (data.strictReferences) errors.push(message);
        else warnings.push(message);
      }
      if (data.strictReferences) {
        const prompt = String(data.prompt || '');
        const promptTokens = new Set([...prompt.matchAll(/@(image|video|audio)(\d+)/g)].map((match) => match[0]));
        const mentionTokens = new Set(mentions.map((item) => String(item.token || '')));
        for (const token of promptTokens) {
          if (!mentionTokens.has(token)) errors.push(`严格引用视频节点 ${node.id} 的token ${token} 未绑定`);
        }
        for (const token of mentionTokens) {
          if (!promptTokens.has(token)) errors.push(`严格引用视频节点 ${node.id} 的mention ${token} 不在提示词中`);
        }
      }
    }
    if (imageTypes.has(node.type) && data.strictReferences) {
      const upstreamMedia = upstreamMediaOf(node, true);
      const mentions = Array.isArray(data.promptMentions) ? data.promptMentions : [];
      const mentioned = new Set(mentions.map((item) => `${item.kind}\u0000${item.url}`));
      const actual = new Set(upstreamMedia.map((item) => `${item.kind}\u0000${item.url}`));
      const unmentioned = [...actual].filter((item) => !mentioned.has(item));
      const dangling = [...mentioned].filter((item) => !actual.has(item));
      if (unmentioned.length) {
        errors.push(`严格引用图像节点 ${node.id} 有未被promptMentions引用的上游素材：${unmentioned.join(', ')}`);
      }
      if (dangling.length) {
        errors.push(`严格引用图像节点 ${node.id} 的promptMentions引用了不存在的上游素材：${dangling.join(', ')}`);
      }
      const prompt = String(data.prompt || '');
      const promptTokens = new Set([...prompt.matchAll(/@(image|video|audio)(\d+)/g)].map((match) => match[0]));
      const mentionTokens = new Set(mentions.map((item) => String(item.token || '')));
      for (const token of promptTokens) {
        if (!mentionTokens.has(token)) errors.push(`严格引用图像节点 ${node.id} 的token ${token} 未绑定`);
      }
      for (const token of mentionTokens) {
        if (!promptTokens.has(token)) errors.push(`严格引用图像节点 ${node.id} 的mention ${token} 不在提示词中`);
      }
    }
  });
  return { valid: errors.length === 0, errors, warnings, nodeCount: nodes.length, edgeCount: edges.length };
}

function validateCanvasCommands(commands) {
  if (!Array.isArray(commands) || commands.length === 0) throw new Error('commands 必须是非空数组');
  if (commands.length > 100) throw new Error('单次最多执行 100 条画布命令');
  for (const command of commands) {
    if (!command || typeof command !== 'object' || typeof command.action !== 'string') {
      throw new Error('commands 中包含无效命令');
    }
    if (['delete_selected', 'delete_nodes', 'delete_edge'].includes(command.action) && command.confirm !== true) {
      throw new Error(`${command.action} 是破坏性操作，必须显式传入 confirm=true`);
    }
  }
  return commands;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const IMAGE_BODY_FIELDS = ['model', 'size', 'n', 'images'];
const VIDEO_BODY_FIELDS = [
  'model', 'duration', 'resolution', 'aspect_ratio', 'images', 'videos', 'audios',
  'generate_audio', 'camerafixed', 'watermark', 'seed', 'frameMode', 'providerParams',
];

function mediaBody(args, fields) {
  const body = {
    providerId: requireString(args, 'providerId'),
    prompt: requireString(args, 'prompt'),
  };
  for (const key of fields) {
    if (args[key] !== undefined) body[key] = args[key];
  }
  return body;
}

async function enqueueCanvasCommands(args, commands, defaultTimeoutMs) {
  const wait = args.wait !== false;
  const timeoutMs = Math.max(1000, Math.min(Number(args.timeoutMs) || defaultTimeoutMs, 30 * 60 * 1000));
  const queued = await requestApi('/mcp/commands', {
    method: 'POST',
    body: JSON.stringify({ canvasId: args.canvasId || '', commands: validateCanvasCommands(commands) }),
  });
  const commandId = queued?.data?.id;
  if (!wait || !commandId) return queued;
  const deadline = Date.now() + timeoutMs;
  let current = queued;
  while (Date.now() < deadline) {
    try {
      current = await requestApi(`/mcp/commands/${encodeURIComponent(commandId)}`, {}, deadline - Date.now());
    } catch (error) {
      if (!error?.retryable) throw error;
      await sleep(350);
      continue;
    }
    const status = current?.data?.status;
    if (status === 'completed' || status === 'failed' || status === 'cancelled') return current;
    await sleep(350);
  }
  return { success: true, data: { id: commandId, status: current?.data?.status || 'queued', timedOut: true, message: '用 canvas_command_status 查询原命令。' } };
}

async function requestApi(path, options = {}, timeoutMs = REQUEST_TIMEOUT_MS, canvasRead) {
  const transport = apiTransport.getStore();
  if (transport) return transport(path, options, timeoutMs, canvasRead);
  const effectiveTimeoutMs = Math.max(1000, Number(timeoutMs) || REQUEST_TIMEOUT_MS);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), effectiveTimeoutMs);
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      signal: controller.signal,
    });
    const raw = await response.text();
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch (_) { body = { raw }; }
    if (!response.ok) {
      throw Object.assign(new Error(body.error || body.message || `画布后端返回 HTTP ${response.status}`), {
        retryable: response.status === 408 || response.status === 429 || response.status >= 500,
      });
    }
    if (body && body.success === false) {
      throw new Error(body.error || body.message || '画布后端返回失败');
    }
    return body;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw Object.assign(new Error(`请求画布后端超时（${effectiveTimeoutMs}ms）：${API_BASE_URL}`), { retryable: true });
    }
    if (error?.code === 'ECONNREFUSED' || error?.cause?.code === 'ECONNREFUSED') {
      throw Object.assign(new Error(`无法连接画布后端：${API_BASE_URL}。请先启动画布应用。`), { retryable: true });
    }
    if (error instanceof TypeError) error.retryable = true;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function callTool(name, rawArgs) {
  const args = requireObject(rawArgs || {});
  switch (name) {
    case 'canvas_list':
      return requestApi('/canvas');
    case 'canvas_get': {
      const canvasId = encodeURIComponent(requireString(args, 'canvasId'));
      const wanted = Array.isArray(args.nodeIds) ? args.nodeIds.map((id) => String(id)) : null;
      const includeEdges = args.includeEdges !== false;
      const canvasRead = wanted || !includeEdges || args.materialsOnly === true
        ? { nodeIds: wanted ?? undefined, includeEdges: includeEdges && args.materialsOnly !== true }
        : undefined;
      const result = await requestApi(`/canvas/${canvasId}`, undefined, undefined, canvasRead);
      if (args.materialsOnly === true) {
        const canvas = canvasData(result);
        const nodes = wanted ? (canvas.nodes || []).filter((node) => wanted.includes(node.id)) : canvas.nodes;
        const query = typeof args.materialQuery === 'string' ? args.materialQuery.trim().toLowerCase() : '';
        const materials = canvasMediaMaterials({ nodes }).filter((item) => !query || [
          item.name, item.nodeLabel, item.assetId, item.assetRole, item.nodeSerialId, `#${item.nodeSerialId}`,
        ].some((value) => String(value ?? '').toLowerCase().includes(query)));
        return { success: true, data: { canvasId: args.canvasId, materials } };
      }
      if (!wanted && includeEdges) return result;
      const sourceNodes = Array.isArray(result?.data?.nodes) ? result.data.nodes : [];
      const sourceEdges = Array.isArray(result?.data?.edges) ? result.data.edges : [];
      let nodes = sourceNodes;
      if (wanted) {
        const byId = new Map();
        for (const node of sourceNodes) {
          if (node?.id) byId.set(String(node.id), node);
        }
        nodes = [];
        for (const id of wanted) {
          const node = byId.get(id);
          if (node) nodes.push(node);
        }
      }
      const keep = new Set(nodes.map((node) => String(node.id)));
      let edges = sourceEdges;
      if (!includeEdges) {
        edges = [];
      } else if (wanted) {
        edges = sourceEdges.filter((edge) => keep.has(String(edge?.source)) && keep.has(String(edge?.target)));
      }
      return {
        ...result,
        data: {
          ...(result?.data || {}),
          nodes,
          edges,
          truncated: true,
          totalNodeCount: result?.data?.totalNodeCount ?? sourceNodes.length,
          returnedNodeCount: nodes.length,
          missingNodeIds: wanted ? wanted.filter((id) => !keep.has(id)) : undefined,
        },
      };
    }
    case 'canvas_create':
      return requestApi('/canvas', {
        method: 'POST',
        body: JSON.stringify(args.name === undefined ? {} : { name: String(args.name) }),
      });
    case 'canvas_update': {
      const canvasId = encodeURIComponent(requireString(args, 'canvasId'));
      const nodes = requireArray(args, 'nodes');
      const edges = requireArray(args, 'edges');
      if (!Number.isSafeInteger(args.revision) || args.revision < 0) {
        throw new Error('canvas_update 需要构建此次更新所用的 canvas_get data.revision');
      }
      const body = { nodes, edges, revision: args.revision };
      if (args.viewport !== undefined) body.viewport = args.viewport;
      if (args.nextNodeSerialId !== undefined) body.nextNodeSerialId = args.nextNodeSerialId;
      if (args.allowEmpty === true) body.allowEmpty = true;
      const suffix = args.allowEmpty === true ? '?allowEmpty=1' : '';
      return requestApi(`/canvas/${canvasId}${suffix}`, { method: 'PUT', body: JSON.stringify(body) });
    }
    case 'canvas_rename':
      return requestApi(`/canvas/${encodeURIComponent(requireString(args, 'canvasId'))}/name`, {
        method: 'PATCH',
        body: JSON.stringify({ name: requireString(args, 'name') }),
      });
    case 'canvas_auto_save': {
      const canvasId = encodeURIComponent(requireString(args, 'canvasId'));
      const body = { nodes: requireArray(args, 'nodes'), edges: requireArray(args, 'edges') };
      if (args.viewport !== undefined) body.viewport = args.viewport;
      if (args.nextNodeSerialId !== undefined) body.nextNodeSerialId = args.nextNodeSerialId;
      return requestApi(`/canvas/${canvasId}/auto-save`, { method: 'POST', body: JSON.stringify(body) });
    }
    case 'canvas_delete':
      if (args.confirm !== true) throw new Error('永久删除需要显式传入 confirm=true');
      return requestApi(`/canvas/${encodeURIComponent(requireString(args, 'canvasId'))}`, { method: 'DELETE' });
    case 'canvas_execute_commands':
      return enqueueCanvasCommands(args, args.commands, 300000);
    case 'canvas_command_status': {
      const command = await requestApi(`/mcp/commands/${encodeURIComponent(requireString(args, 'commandId'))}`);
      if (args.canvasId && command.data?.canvasId !== args.canvasId) throw new Error('命令不属于目标画布');
      return command;
    }
    case 'canvas_run_all':
      return enqueueCanvasCommands(args, [{ action: 'run_all' }], 1800000);
    case 'canvas_run_node':
      return enqueueCanvasCommands(args, [{ action: 'run_node', nodeId: requireString(args, 'nodeId') }], 300000);
    case 'canvas_cancel_run':
      return enqueueCanvasCommands(args, [{ action: 'cancel_run' }], 30000);
    case 'canvas_import_media': {
      const prepared = await importCanvasAwareMedia({ ...args, sources: args.sources, images: args.kind === 'video' || args.kind === 'audio' ? [] : args.sources }, args.kind || 'image');
      if (prepared.imported.length === 0) {
        return {
          reused: true,
          data: { items: prepared.reused, nodeIds: Array.from(new Set(prepared.reused.map((item) => item.sourceNodeId).filter(Boolean))) },
          message: '素材已存在当前画布，未重复上传或创建节点',
        };
      }
      return enqueueCanvasCommands(
        args,
        [{ action: 'import_media', items: prepared.imported, at: args.at }],
        300000,
      );
    }
    case 'canvas_prepare_video': {
      if (Array.isArray(args.references) || args.strictReferences === true) {
        return prepareStrictVideo(args);
      }
      if (args.targetNodeId) throw new Error('更新已有视频节点必须使用严格 references');
      const images = requireArray(args, 'images');
      const prompt = requireString(args, 'prompt');
      if (/@(image|video|audio)\d+/i.test(prompt)) {
        const references = images.map((source) => (
          typeof source === 'string'
            ? { kind: 'image', path: source }
            : { kind: 'image', ...source }
        ));
        return prepareStrictVideo({ ...args, prompt, references });
      }
      if (images.length === 0 || images.length > 30) throw new Error('images 数量必须在 1 到 30 之间');
      const prepared = await importCanvasAwareMedia({ ...args, sources: images, images }, 'image');
      const result = await enqueueCanvasCommands(
        args,
        [{
          action: 'prepare_video',
          items: prepared.items,
          prompt: requireString(args, 'prompt'),
          videoNodeType: args.videoNodeType || 'seedance',
          ...(args.ratio || args.aspect_ratio ? { ratio: String(args.ratio || args.aspect_ratio) } : {}),
          autoRun: args.autoRun !== false,
          mentionIndexes: Array.isArray(args.mentionIndexes) ? args.mentionIndexes : undefined,
          at: args.at,
        }],
        300000,
      );
      return result;
    }
    case 'canvas_find_nodes': {
      const canvasId = encodeURIComponent(requireString(args, 'canvasId'));
      const canvas = canvasData(await requestApi(`/canvas/${canvasId}`, undefined, undefined, { includeEdges: false }));
      const query = String(args.query || '').trim().toLowerCase();
      const serialQuery = query.match(/^(?:g|#|节点)?\s*(\d+)$/)?.[1];
      const type = String(args.type || '').trim().toLowerCase();
      const limit = Math.max(1, Math.min(Number(args.limit) || 50, 200));
      const nodes = (Array.isArray(canvas.nodes) ? canvas.nodes : [])
        .filter((node) => (!type || String(node.type || '').toLowerCase() === type))
        .filter((node) => {
          if (!query) return true;
          if (serialQuery && Number(node.data?.nodeSerialId) === Number(serialQuery)) return true;
          return [node.id, node.type, node.data?.label, nodeText(node)].some((value) => String(value || '').toLowerCase().includes(query));
        })
        .slice(0, limit)
        .map((node) => ({
          id: node.id,
          type: node.type,
          position: node.position,
          label: node.data?.label || node.type || '',
          status: node.data?.status || 'idle',
          taskId: node.data?.taskId || null,
          nodeSerialId: node.data?.nodeSerialId,
          text: nodeText(node).slice(0, 500),
        }));
      return { nodes, count: nodes.length };
    }
    case 'canvas_bind_materials':
      return bindCanvasMaterials(args);
    case 'canvas_set_mentions': {
      const canvasId = requireString(args, 'canvasId');
      const nodeId = requireString(args, 'nodeId');
      const canvas = canvasData(await requestApi(`/canvas/${encodeURIComponent(canvasId)}`));
      const update = buildMentionUpdate(canvas, nodeId, args.prompt, args.mentionIndexes);
      const { data } = canvas.nodes.find((node) => node.id === nodeId);
      const expectedData = Object.fromEntries(['prompt', 'text', 'promptMentions', 'materialOrder'].map((key) => [key, data?.[key] ?? null]));
      return enqueueCanvasCommands(
        { ...args, canvasId },
        [{ action: 'update_node_data', nodeId, expectedData, data: { prompt: update.prompt, promptMentions: update.promptMentions } }],
        300000,
      );
    }
    case 'canvas_wait_task': {
      const canvasId = requireString(args, 'canvasId');
      const nodeId = requireString(args, 'nodeId');
      const taskScope = { nodeIds: [nodeId], includeEdges: false };
      const timeoutMs = Math.max(1000, Math.min(Number(args.timeoutMs) || 1800000, 2 * 60 * 60 * 1000));
      const intervalMs = Math.max(300, Math.min(Number(args.intervalMs) || 1000, 10000));
      const deadline = Date.now() + timeoutMs;
      let last = null;
      while (Date.now() < deadline) {
        const canvas = canvasData(await requestApi(`/canvas/${encodeURIComponent(canvasId)}`, undefined, undefined, taskScope));
        const node = (canvas.nodes || []).find((item) => item.id === nodeId);
        if (!node) throw new Error(`未找到节点：${nodeId}`);
        last = node;
        const status = String(node.data?.status || '').toLowerCase();
        if (['success', 'completed', 'failed', 'error'].includes(status)) {
          return { status, nodeId, taskId: node.data?.taskId || null, outputs: nodeOutputs(node), error: node.data?.error || null };
        }
        await sleep(intervalMs);
      }
      return { status: 'timeout', nodeId, taskId: last?.data?.taskId || null, outputs: last ? nodeOutputs(last) : [], error: '等待任务超时' };
    }
    case 'canvas_get_outputs': {
      const canvasId = encodeURIComponent(requireString(args, 'canvasId'));
      const nodeId = args.nodeId ? String(args.nodeId) : null;
      const outputScope = { nodeIds: nodeId ? [nodeId] : undefined, includeEdges: false };
      const canvas = canvasData(await requestApi(`/canvas/${canvasId}`, undefined, undefined, outputScope));
      const nodes = (canvas.nodes || [])
        .filter((node) => !nodeId || nodeId === node.id)
        .map((node) => ({
          nodeId: node.id,
          type: node.type,
          status: node.data?.status || 'idle',
          taskId: node.data?.taskId || null,
          error: node.data?.error || null,
          outputs: nodeOutputs(node),
        }))
        .filter((item) => item.outputs.length > 0 || item.taskId || item.status !== 'idle');
      return { nodes };
    }
    case 'canvas_validate_workflow': {
      const canvas = canvasData(await requestApi(`/canvas/${encodeURIComponent(requireString(args, 'canvasId'))}`));
      return workflowValidation(canvas);
    }
    case 'canvas_prepare_image': {
      const imageSource = preparedImageSource(args);
      if (Array.isArray(args.references) || args.strictReferences === true) {
        return prepareStrictImage(args, imageSource);
      }
      if (args.targetNodeId) throw new Error('更新已有图像节点必须使用严格 references');
      const images = Array.isArray(args.images) ? args.images : [];
      const sourceNodeIds = Array.isArray(args.sourceNodeIds) ? args.sourceNodeIds : [];
      if (images.length === 0 && sourceNodeIds.length === 0) throw new Error('images 或 sourceNodeIds 至少提供一个');
      if (images.length > 20 || sourceNodeIds.length > 20) throw new Error('参考图片数量不能超过 20');
      const prepared = await importCanvasAwareMedia({ ...args, sources: images, images, sourceNodeIds }, 'image');
      if (prepared.items.length === 0) throw new Error('当前画布没有可用参考图片');
      return enqueueCanvasCommands(
        args,
        [{
          action: 'prepare_image',
          items: prepared.items,
          prompt: requireString(args, 'prompt'),
          imageNodeType: args.imageNodeType || 'image-v4',
          ...(imageSource ? { providerId: imageSource.providerId, model: imageSource.providerModel } : {}),
          ...(args.aspectRatio ? { aspectRatio: args.aspectRatio } : {}),
          autoRun: args.autoRun !== false,
        }],
        300000,
      );
    }
    case 'canvas_apply_template':
      return enqueueCanvasCommands(
        args,
        [{ action: 'apply_template', templateId: requireString(args, 'templateId'), autoRun: args.autoRun === true }],
        300000,
      );
    case 'canvas_tidy_layout': {
      const scope = ['auto', 'selected', 'all'].includes(args.scope) ? args.scope : 'auto';
      return enqueueCanvasCommands(
        args,
        [{
          action: 'tidy_layout',
          scope,
          gap: Number.isFinite(Number(args.gap)) ? Number(args.gap) : undefined,
          columnGap: Number.isFinite(Number(args.columnGap)) ? Number(args.columnGap) : undefined,
          maxRows: Number.isFinite(Number(args.maxRows)) ? Number(args.maxRows) : undefined,
        }],
        300000,
      );
    }
    case 'provider_list': {
      const settings = await requestApi('/settings');
      const providers = Array.isArray(settings.data?.advancedProviders) ? settings.data.advancedProviders : [];
      return {
        providers: providers.map((p) => ({
          id: p.id,
          label: p.label,
          protocol: p.protocol,
          enabled: !!p.enabled,
          imageModels: p.imageModels || [],
          videoModels: p.videoModels || [],
          chatModels: p.chatModels || [],
          defaults: p.defaults || {},
        })),
      };
    }
    case 'image_generate': {
      return requestApi('/proxy/external/image', {
        method: 'POST',
        body: JSON.stringify(mediaBody(args, IMAGE_BODY_FIELDS)),
      }, args.timeoutMs || 600000);
    }
    case 'video_submit':
    case 'video_generate': {
      const pathSuffix = name === 'video_submit' ? '/video/submit' : '/video';
      const defaultTimeout = name === 'video_submit' ? 120000 : 3600000;
      return requestApi(`/proxy/external${pathSuffix}`, {
        method: 'POST',
        body: JSON.stringify(mediaBody(args, VIDEO_BODY_FIELDS)),
      }, args.timeoutMs || defaultTimeout);
    }
    case 'video_query': {
      const q = new URLSearchParams({
        taskId: requireString(args, 'taskId'),
        providerId: requireString(args, 'providerId'),
      }).toString();
      return requestApi(`/proxy/external/video/query?${q}`, {}, args.timeoutMs || 60000);
    }
    case 'video_wait': {
      const waitTimeoutMs = Math.max(1000, Math.min(Number(args.timeoutMs) || 1800000, 2 * 60 * 60 * 1000));
      const q = new URLSearchParams({
        taskId: requireString(args, 'taskId'),
        providerId: requireString(args, 'providerId'),
        wait: 'true',
        timeoutMs: String(waitTimeoutMs),
        intervalMs: String(Math.max(3000, Number(args.intervalMs) || 5000)),
      }).toString();
      return requestApi(`/proxy/external/video/query?${q}`, {}, waitTimeoutMs + 120000);
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

async function handleMessage(message) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(message?.id, -32600, '无效的 JSON-RPC 请求');
  }
  const { id, method, params } = message;
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'hz-wireless-canvas', version: SERVER_VERSION },
        instructions: `通过 ${API_BASE_URL} 操作 HZ-WirelessCanvas 画布，并可直接提交图像/视频生成任务。画布应用必须先运行。素材规则：每次生成前先读取当前画布，按 URL 或 sourceNodeId 捕捉已有图片素材节点并直接连线；只有画布中不存在的外部图片才允许上传，禁止重复上传或新建同图副本。图生图优先调用 canvas_prepare_image；手动编排时使用已有/上传素材节点连线到生成节点，并在提示词中使用 @imageN。不要把图片地址写进图像节点的 data.referenceImages；兼容路径也会把它移到上传素材节点、建立连线并自动补齐 @imageN。排版规则：生成任务按“素材在左、生成节点在右”的布局创建，节点之间保持间距，避免任务互相覆盖；不要依赖模型自行猜测坐标。用户要求整理/排版/对齐画布时，调用 canvas_tidy_layout：按连线依赖从左到右排列，上游节点永远在下游节点左侧，无连线的独立节点按素材在左、生成居中、输出在右归类；不要逐个 update_node_position 猜坐标。`,
      },
    };
  }
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools } };
  if (method === 'tools/call') {
    try {
      const name = requireString(requireObject(params), 'name');
      const result = await callTool(name, params.arguments || {});
      return { jsonrpc: '2.0', id, result: textResult(result) };
    } catch (error) {
      return { jsonrpc: '2.0', id, result: textResult(error?.message || String(error), true) };
    }
  }
  return rpcError(id, -32601, `不支持的方法：${method}`);
}

const AGENT_TOOL_NAMES = new Set([
  'canvas_get', 'canvas_execute_commands', 'canvas_command_status', 'canvas_run_all', 'canvas_run_node',
  'canvas_cancel_run', 'canvas_import_media', 'canvas_prepare_video', 'canvas_find_nodes',
  'canvas_bind_materials', 'canvas_set_mentions', 'canvas_wait_task', 'canvas_get_outputs',
  'canvas_validate_workflow', 'canvas_prepare_image', 'canvas_apply_template', 'canvas_tidy_layout',
  'provider_list',
]);
const AGENT_COMMAND_NAMES = new Set([
  'add_node', 'select_node', 'delete_selected', 'delete_nodes', 'focus_node', 'fit_view',
  'set_viewport', 'update_node_data', 'update_node_position', 'add_edge', 'delete_edge',
  'run_all', 'run_node', 'run_selected', 'cancel_run', 'import_media',
  'prepare_video', 'prepare_image', 'apply_template', 'tidy_layout',
]);

function prepareAgentToolCall(name, rawArgs, canvasId, approved = false) {
  if (!AGENT_TOOL_NAMES.has(name)) throw new Error(`智能体不可调用工具：${name}`);
  if (typeof canvasId !== 'string' || !canvasId.trim()) throw new Error('请先打开目标画布');
  const args = { ...requireObject(rawArgs || {}) };
  if (args.canvasId && args.canvasId !== canvasId) throw new Error('智能体只能操作当前画布');
  args.canvasId = canvasId;
  args.wait = true;
  const risks = new Set();
  if (['canvas_run_all', 'canvas_run_node'].includes(name)) risks.add('运行节点，可能调用付费生成 API');
  if (name === 'canvas_set_mentions') risks.add('覆盖节点提示词与素材引用');
  if (name === 'canvas_bind_materials') risks.add('更新目标节点的素材连线与提示词引用');
  if (name === 'canvas_import_media') risks.add('导入素材并写入本地文件');
  if (['canvas_prepare_video', 'canvas_prepare_image'].includes(name)) {
    args.autoRun = false;
    args.allowNumericPrompt = false;
    const canvasSourcesOnly = Array.isArray(args.references) && args.references.length > 0
      && args.references.every((item) => item?.sourceNodeId || (
        item?.assetId && !item.path && !item.url && !item.source && !item.dataUrl
      ));
    if (!canvasSourcesOnly) risks.add('导入素材并写入本地文件');
    if (args.targetNodeId) risks.add('更新已有节点的提示词与素材引用');
    if (args.replaceMaterialEdges === true) risks.add('移除目标节点未使用的旧素材线');
  }
  if (name === 'canvas_apply_template') args.autoRun = false;
  if (name === 'canvas_execute_commands') {
    if (!Array.isArray(args.commands) || !args.commands.length || args.commands.length > 100) throw new Error('需要 1 到 100 条命令');
    args.commands = args.commands.map((command) => {
      if (!command || !AGENT_COMMAND_NAMES.has(command.action)) throw new Error(`不支持的画布命令：${command?.action}`);
      if (['delete_selected', 'delete_nodes', 'delete_edge'].includes(command.action) || command.removeEdgeIds?.length) risks.add('删除节点或连线');
      if (command.action === 'update_node_data') risks.add('覆盖节点指定字段');
      if (['run_all', 'run_node', 'run_selected'].includes(command.action)) risks.add('运行节点，可能调用付费生成 API');
      const preparing = ['prepare_video', 'prepare_image', 'apply_template'].includes(command.action);
      return { ...command, ...(preparing && { autoRun: false }), confirm: approved === true };
    });
  }
  if (risks.size && approved !== true) {
    const error = new Error(Array.from(risks).join('；'));
    error.code = 'CONFIRMATION_REQUIRED';
    throw error;
  }
  return args;
}

module.exports = {
  tools,
  agentTools: tools.filter((tool) => AGENT_TOOL_NAMES.has(tool.name)),
  prepareAgentToolCall,
  callToolWithTransport: (name, args, transport) => apiTransport.run(transport, () => callTool(name, args)),
  canvasMediaMaterials,
  normalizeStrictReferences,
  mediaTokenPlan,
  strictPromptInput,
  uploadDataForReference,
};

if (require.main === module) {
  let inputBuffer = '';
  let messageChain = Promise.resolve();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    inputBuffer += chunk;
    const lines = inputBuffer.split(/\r?\n/);
    inputBuffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      messageChain = messageChain.then(async () => {
        let message;
        try {
          message = JSON.parse(line);
        } catch (_) {
          writeMessage(rpcError(null, -32700, '无法解析 JSON-RPC 请求'));
          return;
        }
        const response = await handleMessage(message);
        if (response) writeMessage(response);
      }).catch((error) => {
        process.stderr.write(`[mcp-canvas] ${error?.stack || error}\n`);
      });
    }
  });

  process.stdin.on('end', () => {
    messageChain.finally(() => process.exit(0));
  });

  process.on('uncaughtException', (error) => {
    process.stderr.write(`[mcp-canvas] ${error?.stack || error}\n`);
  });
}


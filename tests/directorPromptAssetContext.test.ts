import assert from "node:assert/strict";
import test from "node:test";

import {
  buildProjectPromptAssetContext,
  injectMatchedAssetsIntoPrompt,
  matchPromptAssets,
} from "../src/features/directorWorkbench/app/services/promptAssetContext.js";

const project = {
  characters: [
    { id: "c1", name: "林墨", role: "刑警", description: "短发，深色夹克", assetPrompt: "保持短发与深色夹克", referenceImage: "/files/linmo.png" },
    { id: "c2", name: "苏遥", role: "记者", description: "长发，米色风衣", referenceImage: "/files/suyao.png" },
  ],
  scenes: [
    { id: "s1", name: "废弃影院", location: "废弃影院", description: "破损红色座椅与银幕", assetPrompt: "无人空镜，潮湿灰尘", referenceImage: "/files/cinema.png" },
    { id: "s2", name: "天台", location: "旧楼天台", description: "城市夜景", referenceImage: "/files/roof.png" },
  ],
  props: [
    { id: "p1", name: "旧胶片盒", category: "线索道具", function: "林墨寻找的证物", description: "锈蚀圆形铁盒，盒盖有划痕", assetPrompt: "白底单体锈蚀胶片盒", referenceImage: "/files/film-can.png" },
    { id: "p2", name: "黑色雨伞", category: "随身物品", description: "折叠雨伞", referenceImage: "/files/umbrella.png" },
  ],
  assets: [],
  script: [
    { id: "scene-1", title: "第1场 废弃影院 夜", location: "废弃影院", beat: "林墨走到银幕前寻找旧胶片盒。" },
  ],
};

test("按文本自动匹配正确角色、场景和道具，不混入无关资产", () => {
  const result = matchPromptAssets(project, "林墨进入废弃影院，寻找旧胶片盒");
  assert.deepEqual(result.characters.map((item) => item.name), ["林墨"]);
  assert.deepEqual(result.scenes.map((item) => item.name), ["废弃影院"]);
  assert.deepEqual(result.props.map((item) => item.name), ["旧胶片盒"]);
});

test("提交给 LLM 的上下文包含三类资产规范和实名参考图", () => {
  const context = buildProjectPromptAssetContext(project);
  assert.match(context, /角色「林墨」/);
  assert.match(context, /身份：刑警/);
  assert.match(context, /场景「废弃影院」/);
  assert.match(context, /道具「旧胶片盒」/);
  assert.match(context, /白底单体锈蚀胶片盒/);
  assert.match(context, /\/files\/film-can\.png/);
  assert.match(context, /场次1.*角色：林墨；场景：废弃影院；道具：旧胶片盒/);
  assert.doesNotMatch(context, /角色「苏遥」/);
  assert.doesNotMatch(context, /黑色雨伞/);
});

test("最终 Prompt 自动写入匹配道具，不需要用户解释图序号", () => {
  const prompt = injectMatchedAssetsIntoPrompt("【基础设定】\n林墨站在废弃影院，拿起旧胶片盒。", project);
  assert.match(prompt, /自动匹配资产/);
  assert.match(prompt, /角色「林墨」＝刑警/);
  assert.match(prompt, /场景「废弃影院」/);
  assert.match(prompt, /道具「旧胶片盒」/);
  assert.doesNotMatch(prompt, /苏遥/);
  assert.doesNotMatch(prompt, /黑色雨伞/);
});

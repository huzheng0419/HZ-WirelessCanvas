import assert from "node:assert/strict";
import test from "node:test";

import {
  buildScriptAssetChunks,
  extractAssetsFromScriptChunks,
  mergeCompactAssetExtractions,
} from "../src/features/directorWorkbench/app/services/scriptAssetExtractionService.js";

test("20000 字剧本被拆成多个受限片段，并保持场次不跨边界", () => {
  const script = Array.from({ length: 8 }, (_, index) => ({
    id: `scene-${index + 1}`,
    title: `第${index + 1}场 地点${index + 1}`,
    location: `地点${index + 1}`,
    beat: "角色在空间中完成一段连续动作。".repeat(500),
  }));
  const chunks = buildScriptAssetChunks({ script }, { maxChars: 6500 });
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every((chunk) => chunk.text.length <= 6500));
  assert.ok(chunks.every((chunk) => chunk.sceneIds.length === 1 || chunk.sceneStart < chunk.sceneEnd));
  assert.deepEqual([...new Set(chunks.flatMap((chunk) => chunk.sceneIds))].sort(), script.map((scene) => scene.id).sort());
});

test("跨片段同名角色、场景和道具会去重并保留场次关系", () => {
  const project = {
    script: [
      { id: "s1", title: "第一场", location: "旧影院" },
      { id: "s2", title: "第二场", location: "天台" },
    ],
  };
  const merged = mergeCompactAssetExtractions([
    {
      scriptScenes: [{ id: "s1", title: "第一场", location: "旧影院", characterNames: ["林墨"], propNames: ["旧胶片盒"] }],
      characters: [{ name: "林墨", role: "刑警", sceneRefs: ["s1"] }],
      locations: [{ name: "旧影院", location: "旧影院", sceneRefs: ["s1"] }],
      props: [{ name: "旧胶片盒", category: "线索道具", sceneRefs: ["s1"] }],
    },
    {
      scriptScenes: [{ id: "s2", title: "第二场", location: "天台", characterNames: ["林墨"], propNames: ["旧胶片盒"] }],
      characters: [{ name: "林墨", role: "刑警", sceneRefs: ["s2"] }],
      locations: [{ name: "天台", location: "天台", sceneRefs: ["s2"] }],
      props: [{ name: "旧胶片盒", category: "线索道具", sceneRefs: ["s2"] }],
    },
  ], project);

  assert.equal(merged.characters.length, 1);
  assert.deepEqual(merged.characters[0].sceneIds.sort(), ["s1", "s2"]);
  assert.equal(merged.locations.length, 2);
  assert.equal(merged.props.length, 1);
  assert.deepEqual(merged.props[0].sceneIds.sort(), ["s1", "s2"]);
});

test("单个片段失败时只重试该片段，成功片段结果不会丢失", async () => {
  const calls = [];
  let failedOnce = false;
  const project = {
    script: [
      { id: "s1", title: "第一场", location: "旧影院", beat: "林墨寻找旧胶片盒。".repeat(8) },
      { id: "s2", title: "第二场", location: "天台", beat: "林墨拿起旧胶片盒。".repeat(8) },
    ],
  };
  const result = await extractAssetsFromScriptChunks({
    project,
    skillContext: "资产规则",
    templates: {},
    maxChunkChars: 120,
    retries: 1,
    chatCompletion: async ({ userPrompt }) => {
      calls.push(userPrompt);
      if (!failedOnce && userPrompt.includes("场次 2-2")) {
        failedOnce = true;
        throw new Error("fetch failed");
      }
      const isSecond = userPrompt.includes("场次 2-2");
      return {
        content: JSON.stringify({
          scriptScenes: [{ id: isSecond ? "s2" : "s1", title: isSecond ? "第二场" : "第一场", location: isSecond ? "天台" : "旧影院", characterNames: ["林墨"], propNames: ["旧胶片盒"] }],
          characters: [{ name: "林墨", sceneRefs: [isSecond ? "s2" : "s1"] }],
          locations: [{ name: isSecond ? "天台" : "旧影院", location: isSecond ? "天台" : "旧影院", sceneRefs: [isSecond ? "s2" : "s1"] }],
          props: [{ name: "旧胶片盒", sceneRefs: [isSecond ? "s2" : "s1"] }],
        }),
      };
    },
  });

  assert.equal(result.characters.length, 1);
  assert.equal(result.scenes.length, 2);
  assert.equal(result.props.length, 1);
  assert.equal(calls.filter((prompt) => prompt.includes("场次 2-2")).length, 2);
});

test("超时/中止类错误不重复重试（下游僵死），成功片段结果仍保留", async () => {
  const calls = [];
  const project = {
    script: [
      { id: "s1", title: "第一场", location: "旧影院", beat: "林墨寻找旧胶片盒。".repeat(8) },
      { id: "s2", title: "第二场", location: "天台", beat: "林墨拿起旧胶片盒。".repeat(8) },
    ],
  };
  const result = await extractAssetsFromScriptChunks({
    project,
    skillContext: "资产规则",
    templates: {},
    maxChunkChars: 120,
    retries: 2,
    chatCompletion: async ({ userPrompt }) => {
      calls.push(userPrompt);
      if (userPrompt.includes("场次 2-2")) {
        const err = new Error("LLM 请求超时");
        err.name = "TimeoutError";
        throw err;
      }
      return {
        content: JSON.stringify({
          scriptScenes: [{ id: "s1", title: "第一场", location: "旧影院", characterNames: ["林墨"], propNames: [] }],
          characters: [{ name: "林墨", sceneRefs: ["s1"] }],
          locations: [{ name: "旧影院", location: "旧影院", sceneRefs: ["s1"] }],
          props: [],
        }),
      };
    },
  });

  // 超时片段只调用一次，绝不因「重试」被拖成 3 次相同的超时等待。
  assert.equal(calls.filter((prompt) => prompt.includes("场次 2-2")).length, 1);
  // 成功片段结果仍然保留，并标记为部分失败。
  assert.equal(result.characters.length, 1);
  assert.equal(result.scenes.length, 1);
  assert.equal(result.extraction.partial, true);
});

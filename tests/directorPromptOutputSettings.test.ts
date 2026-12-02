import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPromptOutputSettings,
  promptGroupDurations,
} from '../src/features/directorWorkbench/app/services/promptOutputSettings.js';

describe('director prompt output settings', () => {
  it('keeps every 60 second group at 15 seconds', () => {
    assert.deepEqual(promptGroupDurations({ parameters: { duration: 60 } }), [15, 15, 15, 15]);
  });

  it('uses the remainder only for the final 70 second group', () => {
    assert.deepEqual(promptGroupDurations({ parameters: { duration: 70 } }), [15, 15, 15, 15, 10]);
  });

  it('writes total duration, current group duration, and aspect ratio into the prompt', () => {
    const prompt = applyPromptOutputSettings(
      '测试组（00-15秒）\n\n【氛围与画质】\n电影质感',
      { parameters: { duration: 70, aspectRatio: '9:16' } },
      4,
    );

    assert.match(prompt, /测试组（00-10秒）/);
    assert.match(prompt, /项目总时长 70 秒/);
    assert.match(prompt, /当前组时长 00-10 秒/);
    assert.match(prompt, /画幅 9:16/);
  });

  it('supports auto duration without creating fixed groups', () => {
    assert.deepEqual(promptGroupDurations({ parameters: { duration: 'auto' } }), []);

    const prompt = applyPromptOutputSettings(
      '测试组（00-15秒）\n\n【氛围与画质】\n电影质感',
      { parameters: { duration: 'auto', aspectRatio: '16:9' } },
    );

    assert.match(prompt, /项目总时长 auto/);
    assert.match(prompt, /当前组时长由剧情节奏自动决定/);
    assert.match(prompt, /测试组（00-15秒）/);
  });
});

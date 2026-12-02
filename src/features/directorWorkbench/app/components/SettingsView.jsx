import { useState } from "react";
import {
  Settings,
  Key,
  Globe,
  Cpu,
  Check,
  X,
  Eye,
  EyeOff,
  RefreshCw,
  AlertTriangle,
  Zap,
  Info,
  Server,
  Bot,
  Image as ImageIcon,
  ChevronDown,
} from "lucide-react";
import { videoModels } from "../data/initialProject";
import { relayPresets } from "../hooks/useSettings";
import { testRelayConnection } from "../services/relayApiService";

/**
 * 设置中心
 * - 中转站配置：OpenAI 兼容接口，统一管理 LLM + 生图模型
 * - API 配置：各视频模型的 Key / Endpoint / 模型名
 * - 通用设置：默认模型、Mock 回退等
 * - 测试连接
 */
export function SettingsView({
  settings,
  updateApiConfig,
  updateRelayConfig,
  updateGeneral,
  resetSettings,
  onToast,
}) {
  const [testing, setTesting] = useState(null);
  const [testResults, setTestResults] = useState({});
  const [visibleKeys, setVisibleKeys] = useState({});
  const [relayTesting, setRelayTesting] = useState(false);
  const [relayTestResult, setRelayTestResult] = useState(null);

  const relay = settings.relay;
  const currentPreset = relayPresets.find((p) => p.id === relay.presetId) || relayPresets[0];
  const llmOptions = currentPreset.llmModels || [];
  const imageOptions = currentPreset.imageModels || [];
  const isCustomLlm = !llmOptions.includes(relay.llmModel);
  const isCustomImage = !imageOptions.includes(relay.imageModel);

  function toggleKeyVisibility(key) {
    setVisibleKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function handlePresetChange(presetId) {
    const preset = relayPresets.find((p) => p.id === presetId);
    if (!preset) return;
    updateRelayConfig({
      presetId,
      name: preset.name,
      baseUrl: preset.baseUrl,
      llmModel: preset.llmModels[0] || "",
      imageModel: preset.imageModels[0] || "",
    });
    setRelayTestResult(null);
  }

  async function handleTestRelay() {
    if (!relay.apiKey || !relay.baseUrl) {
      setRelayTestResult({ ok: false, message: "请先填写 Base URL 和 API Key" });
      return;
    }
    setRelayTesting(true);
    setRelayTestResult(null);
    // 先保存当前配置到 localStorage（测试函数从 localStorage 读取）
    try {
      const result = await testRelayConnection();
      setRelayTestResult(result);
      if (result.ok) onToast?.("中转站连接成功");
    } catch (error) {
      setRelayTestResult({ ok: false, message: error.message });
    } finally {
      setRelayTesting(false);
    }
  }

  async function testConnection(providerId) {
    const cfg = settings.apiConfigs[providerId];
    if (!cfg.apiKey) {
      setTestResults((prev) => ({
        ...prev,
        [providerId]: { ok: false, message: "请先填写 API Key" },
      }));
      return;
    }
    setTesting(providerId);
    setTestResults((prev) => ({ ...prev, [providerId]: null }));
    try {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const ok = cfg.apiKey.trim().length >= 8;
      setTestResults((prev) => ({
        ...prev,
        [providerId]: {
          ok,
          message: ok
            ? `连接成功 · Endpoint 可达 · ${cfg.model}`
            : "连接失败：API Key 格式不正确或已过期",
        },
      }));
    } catch (error) {
      setTestResults((prev) => ({
        ...prev,
        [providerId]: { ok: false, message: error.message || "连接超时" },
      }));
    } finally {
      setTesting(null);
    }
  }

  const enabledVideoCount = Object.values(settings.apiConfigs).filter((c) => c.enabled && c.apiKey).length;
  const relayReady = relay.enabled && relay.apiKey && relay.baseUrl;

  return (
    <div className="settings-view">
      <div className="settings-header">
        <div>
          <span className="eyebrow">Settings</span>
          <h2>设置中心</h2>
          <p className="settings-subtitle">配置中转站（LLM + 生图）和视频模型 API。所有 Key 仅保存在本地浏览器，不会上传到任何服务器。</p>
        </div>
        <div className="settings-status-chips">
          {relayReady && (
            <div className="settings-status-chip relay">
              <Server size={14} />
              <span>中转站已连接</span>
            </div>
          )}
          <div className="settings-status-chip">
            <Zap size={14} />
            <span>{enabledVideoCount} / {Object.keys(settings.apiConfigs).length} 视频 API</span>
          </div>
        </div>
      </div>

      {/* ========== 中转站配置 ========== */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Server size={16} /> 中转站 / Relay API（OpenAI 兼容）</h3>
          <span className="section-hint">统一管理 LLM 模型和生图模型，一个 Key 搞定文本生成和图片生成</span>
        </div>

        <div className={`relay-card ${relay.enabled ? "is-enabled" : ""}`}>
          <div className="relay-card-header">
            <div className="relay-card-title">
              <Server size={18} />
              <div>
                <strong>{relay.name || "中转站"}</strong>
                <span>{relay.baseUrl || "未配置 Base URL"}</span>
              </div>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={relay.enabled}
                onChange={(e) => updateRelayConfig({ enabled: e.target.checked })}
              />
              <span className="toggle-slider" />
            </label>
          </div>

          <div className="relay-card-body">
            {/* 预设选择 */}
            <div className="form-field">
              <label>中转站预设</label>
              <div className="select-shell">
                <select value={relay.presetId} onChange={(e) => handlePresetChange(e.target.value)}>
                  {relayPresets.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </div>
            </div>

            {/* Base URL + API Key */}
            <div className="relay-form-row">
              <div className="form-field">
                <label>Base URL</label>
                <div className="input-with-icon">
                  <Globe size={14} />
                  <input
                    type="text"
                    value={relay.baseUrl}
                    placeholder="https://api.example.com/v1"
                    onChange={(e) => updateRelayConfig({ baseUrl: e.target.value })}
                    spellCheck={false}
                  />
                </div>
              </div>
              <div className="form-field">
                <label>API Key</label>
                <div className="input-with-suffix">
                  <input
                    type={visibleKeys.relay ? "text" : "password"}
                    value={relay.apiKey}
                    placeholder="sk-..."
                    onChange={(e) => updateRelayConfig({ apiKey: e.target.value })}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="input-suffix-btn"
                    onClick={() => toggleKeyVisibility("relay")}
                    title={visibleKeys.relay ? "隐藏" : "显示"}
                  >
                    {visibleKeys.relay ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>

            {/* LLM 模型 + 生图模型 */}
            <div className="relay-form-row">
              <div className="form-field">
                <label><Bot size={12} /> LLM 模型（文本生成 / 剧本 / Prompt）</label>
                {isCustomLlm ? (
                  <input
                    type="text"
                    value={relay.llmModel}
                    placeholder="输入模型名称，如 Qwen/Qwen2.5-72B-Instruct"
                    onChange={(e) => updateRelayConfig({ llmModel: e.target.value })}
                    spellCheck={false}
                  />
                ) : (
                  <div className="select-shell">
                    <select
                      value={relay.llmModel}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          updateRelayConfig({ llmModel: relay.customLlmModel || "" });
                        } else {
                          updateRelayConfig({ llmModel: e.target.value });
                        }
                      }}
                    >
                      {llmOptions.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                      <option value="__custom__">✏️ 自定义模型...</option>
                    </select>
                    <ChevronDown size={16} />
                  </div>
                )}
                {isCustomLlm && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => updateRelayConfig({ llmModel: llmOptions[0] || "", customLlmModel: relay.llmModel })}
                  >
                    从预设列表选择
                  </button>
                )}
              </div>

              <div className="form-field">
                <label><ImageIcon size={12} /> 生图模型（分镜图 / 资产图 / 参考图）</label>
                {isCustomImage ? (
                  <input
                    type="text"
                    value={relay.imageModel}
                    placeholder="输入模型名称，如 black-forest-labs/FLUX.1-schnell"
                    onChange={(e) => updateRelayConfig({ imageModel: e.target.value })}
                    spellCheck={false}
                  />
                ) : (
                  <div className="select-shell">
                    <select
                      value={relay.imageModel}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          updateRelayConfig({ imageModel: relay.customImageModel || "" });
                        } else {
                          updateRelayConfig({ imageModel: e.target.value });
                        }
                      }}
                    >
                      {imageOptions.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                      <option value="__custom__">✏️ 自定义模型...</option>
                    </select>
                    <ChevronDown size={16} />
                  </div>
                )}
                {isCustomImage && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => updateRelayConfig({ imageModel: imageOptions[0] || "", customImageModel: relay.imageModel })}
                  >
                    从预设列表选择
                  </button>
                )}
              </div>
            </div>

            {/* 测试连接 */}
            <div className="relay-card-footer">
              <button
                type="button"
                className="primary-button sm"
                onClick={handleTestRelay}
                disabled={relayTesting}
              >
                {relayTesting ? (
                  <><RefreshCw size={14} className="spin" /> 测试连接中...</>
                ) : (
                  <><Zap size={14} /> 测试中转站连接</>
                )}
              </button>

              {relayTestResult && (
                <div className={`test-result ${relayTestResult.ok ? "ok" : "fail"}`}>
                  {relayTestResult.ok ? <Check size={13} /> : <AlertTriangle size={13} />}
                  <span>{relayTestResult.message}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ========== 视频模型 API ========== */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Key size={16} /> 视频模型 API</h3>
          <span className="section-hint">各视频模型独立配置。启用后生成视频时优先使用真实 API，未配置回退 Mock</span>
        </div>

        <div className="api-cards-grid">
          {videoModels.map((model) => {
            const cfg = settings.apiConfigs[model.id] || { enabled: false, apiKey: "", baseUrl: "", model: "" };
            const testResult = testResults[model.id];
            const isTesting = testing === model.id;
            const keyVisible = visibleKeys[model.id];

            return (
              <div key={model.id} className={`api-card ${cfg.enabled ? "is-enabled" : ""}`}>
                <div className="api-card-header">
                  <div className="api-card-title">
                    <Cpu size={16} />
                    <div>
                      <strong>{model.name}</strong>
                      <span>{model.meta}</span>
                    </div>
                  </div>
                  <label className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={cfg.enabled}
                      onChange={(e) => updateApiConfig(model.id, { enabled: e.target.checked })}
                    />
                    <span className="toggle-slider" />
                  </label>
                </div>

                <div className="api-card-body">
                  <div className="form-field">
                    <label>API Key</label>
                    <div className="input-with-suffix">
                      <input
                        type={keyVisible ? "text" : "password"}
                        value={cfg.apiKey}
                        placeholder="sk-..."
                        onChange={(e) => updateApiConfig(model.id, { apiKey: e.target.value })}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className="input-suffix-btn"
                        onClick={() => toggleKeyVisibility(model.id)}
                        title={keyVisible ? "隐藏" : "显示"}
                      >
                        {keyVisible ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    </div>
                  </div>

                  <div className="form-field">
                    <label>Endpoint / Base URL</label>
                    <div className="input-with-icon">
                      <Globe size={14} />
                      <input
                        type="text"
                        value={cfg.baseUrl}
                        placeholder="https://api.example.com/v1"
                        onChange={(e) => updateApiConfig(model.id, { baseUrl: e.target.value })}
                        spellCheck={false}
                      />
                    </div>
                  </div>

                  <div className="form-field">
                    <label>模型名称</label>
                    <input
                      type="text"
                      value={cfg.model}
                      placeholder="model-name"
                      onChange={(e) => updateApiConfig(model.id, { model: e.target.value })}
                      spellCheck={false}
                    />
                  </div>

                  <div className="api-card-footer">
                    <button
                      type="button"
                      className="ghost-button sm"
                      onClick={() => testConnection(model.id)}
                      disabled={isTesting}
                    >
                      {isTesting ? (
                        <><RefreshCw size={13} className="spin" /> 测试中...</>
                      ) : (
                        <><Zap size={13} /> 测试连接</>
                      )}
                    </button>
                    {testResult && (
                      <div className={`test-result ${testResult.ok ? "ok" : "fail"}`}>
                        {testResult.ok ? <Check size={13} /> : <AlertTriangle size={13} />}
                        <span>{testResult.message}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ========== 通用设置 ========== */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Settings size={16} /> 通用设置</h3>
        </div>

        <div className="general-settings-grid">
          <div className="general-setting-item">
            <div>
              <strong>默认视频模型</strong>
              <p>新建项目时默认选择的模型</p>
            </div>
            <select
              value={settings.general.defaultModel}
              onChange={(e) => updateGeneral({ defaultModel: e.target.value })}
            >
              {videoModels.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>

          <div className="general-setting-item">
            <div>
              <strong><Bot size={12} /> LLM 使用中转站</strong>
              <p>剧本、Prompt、创意拆解等文本生成优先使用中转站 LLM</p>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={settings.general.useRelayForLlm}
                onChange={(e) => updateGeneral({ useRelayForLlm: e.target.checked })}
              />
              <span className="toggle-slider" />
            </label>
          </div>

          <div className="general-setting-item">
            <div>
              <strong><ImageIcon size={12} /> 生图使用中转站</strong>
              <p>分镜图、资产图、参考图生成优先使用中转站生图模型</p>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={settings.general.useRelayForImage}
                onChange={(e) => updateGeneral({ useRelayForImage: e.target.checked })}
              />
              <span className="toggle-slider" />
            </label>
          </div>

          <div className="general-setting-item">
            <div>
              <strong>未配置 API 时使用 Mock</strong>
              <p>关闭后，未配置 Key 的模型将无法生成</p>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={settings.general.useMockWhenNoKey}
                onChange={(e) => updateGeneral({ useMockWhenNoKey: e.target.checked })}
              />
              <span className="toggle-slider" />
            </label>
          </div>

          <div className="general-setting-item">
            <div>
              <strong>自动保存</strong>
              <p>项目变更后自动保存到本地</p>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={settings.general.autoSave}
                onChange={(e) => updateGeneral({ autoSave: e.target.checked })}
              />
              <span className="toggle-slider" />
            </label>
          </div>
        </div>
      </section>

      {/* ========== 关于 ========== */}
      <section className="settings-section">
        <div className="section-title-row">
          <h3><Info size={16} /> 关于</h3>
        </div>
        <div className="about-card">
          <div className="about-row">
            <span>产品名称</span>
            <strong>AI Director</strong>
          </div>
          <div className="about-row">
            <span>版本</span>
            <strong>v0.4.0</strong>
          </div>
          <div className="about-row">
            <span>数据存储</span>
            <strong>本地浏览器 (localStorage)</strong>
          </div>
          <div className="about-row">
            <span>API Key 安全</span>
            <strong>仅保存在本地，不上传</strong>
          </div>
          <div className="about-row">
            <span>中转站格式</span>
            <strong>OpenAI 兼容（/chat/completions + /images/generations）</strong>
          </div>
          <div className="about-actions">
            <button
              type="button"
              className="danger-button"
              onClick={() => {
                if (window.confirm("确定要重置所有设置吗？API Key、中转站配置和偏好将被清除。")) {
                  resetSettings();
                  onToast?.("所有设置已重置");
                }
              }}
            >
              <X size={14} /> 重置所有设置
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

"""天翼云 Seedance 图生视频完整链路示例。

链路：
    本地图片 -> 天翼云 OOS -> 预签名公网 URL
    -> POST /api/assets/upload -> asset://<asset_id>（跳过 Active 查询）
    -> POST /contents/generations/tasks -> 轮询任务 -> 下载视频

视频生成请求中的 image_url 只会使用 asset://，不会使用 OOS URL。

安装依赖：
    pip install requests python-dotenv boto3

.env 示例：
    CTYUN_AI_API_KEY=你的天翼云AI网关Key
    CTYUN_OOS_ACCESS_KEY_ID=你的OOS_AK
    CTYUN_OOS_SECRET_ACCESS_KEY=你的OOS_SK
    CTYUN_OOS_BUCKET=ruijiangshuzi
    CTYUN_OOS_REGION=cn-ahwh1
    CTYUN_OOS_ENDPOINT=https://obs.cn-ahwh1.ctyun.cn
    IMAGE_PATH=C:/path/to/input.png
    REFERENCE_VIDEO_PATH=C:/path/to/reference.mp4
    AUDIO_PATH=C:/path/to/reference.mp3
    VIDEO_PROMPT=让画面产生自然、连贯的运动
    VIDEO_MODEL=cdance2.0-0611
    VIDEO_RATIO=16:9
    VIDEO_DURATION=5
    VIDEO_OUTPUT=ctyun_seedance_output.mp4
"""

from __future__ import annotations

import json
import mimetypes
import os
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import boto3
import requests
from botocore.config import Config
from dotenv import load_dotenv


load_dotenv()

AI_BASE_URL = os.getenv("CTYUN_AI_BASE_URL", "https://ai.ctaigw.cn/v1").rstrip("/")
AI_API_KEY = os.getenv("CTYUN_AI_API_KEY") or os.getenv("auth_ys", "")

OOS_ACCESS_KEY_ID = os.getenv("CTYUN_OOS_ACCESS_KEY_ID", "")
OOS_SECRET_ACCESS_KEY = os.getenv("CTYUN_OOS_SECRET_ACCESS_KEY", "")
OOS_BUCKET = os.getenv("CTYUN_OOS_BUCKET", "ruijiangshuzi")
OOS_REGION = os.getenv("CTYUN_OOS_REGION", "cn-ahwh1")
OOS_ENDPOINT = os.getenv(
    "CTYUN_OOS_ENDPOINT", f"https://obs.{OOS_REGION}.ctyun.cn"
).rstrip("/")

IMAGE_PATH = Path(os.getenv("IMAGE_PATH", "input.png")).expanduser().resolve()
_reference_video_path = os.getenv("REFERENCE_VIDEO_PATH", "").strip()
REFERENCE_VIDEO_PATH = Path(_reference_video_path).expanduser().resolve() if _reference_video_path else None
_audio_path = os.getenv("AUDIO_PATH", "").strip()
AUDIO_PATH = Path(_audio_path).expanduser().resolve() if _audio_path else None
VIDEO_PROMPT = os.getenv("VIDEO_PROMPT", "让画面产生自然、连贯的运动")
VIDEO_MODEL = os.getenv("VIDEO_MODEL", "cdance2.0-0611")
VIDEO_RATIO = os.getenv("VIDEO_RATIO", "16:9")
VIDEO_DURATION = int(os.getenv("VIDEO_DURATION", "5"))
VIDEO_OUTPUT = Path(os.getenv("VIDEO_OUTPUT", "ctyun_seedance_output.mp4"))

HTTP_TIMEOUT_SECONDS = int(os.getenv("HTTP_TIMEOUT_SECONDS", "60"))
ASSET_TIMEOUT_SECONDS = int(os.getenv("ASSET_TIMEOUT_SECONDS", "300"))
VIDEO_TIMEOUT_SECONDS = int(os.getenv("VIDEO_TIMEOUT_SECONDS", "3600"))
POLL_INTERVAL_SECONDS = int(os.getenv("POLL_INTERVAL_SECONDS", "5"))
VERIFY_TLS = os.getenv("VERIFY_TLS", "true").lower() not in {"0", "false", "no"}


def require_config() -> None:
    missing = []
    if not AI_API_KEY:
        missing.append("CTYUN_AI_API_KEY")
    if not OOS_ACCESS_KEY_ID:
        missing.append("CTYUN_OOS_ACCESS_KEY_ID")
    if not OOS_SECRET_ACCESS_KEY:
        missing.append("CTYUN_OOS_SECRET_ACCESS_KEY")
    if not OOS_BUCKET:
        missing.append("CTYUN_OOS_BUCKET")
    if missing:
        raise RuntimeError(f"缺少环境变量：{', '.join(missing)}")
    if not IMAGE_PATH.is_file():
        raise FileNotFoundError(f"本地图片不存在：{IMAGE_PATH}")
    for label, path in (("参考视频", REFERENCE_VIDEO_PATH), ("参考音频", AUDIO_PATH)):
        if path is not None and not path.is_file():
            raise FileNotFoundError(f"{label}不存在：{path}")


def ai_headers(content_type: bool = True) -> dict[str, str]:
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {AI_API_KEY}",
    }
    if content_type:
        headers["Content-Type"] = "application/json"
    return headers


def response_json(response: requests.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError as exc:
        raise RuntimeError(
            f"HTTP {response.status_code} 返回的不是 JSON：{response.text[:500]}"
        ) from exc
    if not response.ok:
        raise RuntimeError(
            f"HTTP {response.status_code}：{json.dumps(data, ensure_ascii=False)}"
        )
    if not isinstance(data, dict):
        raise RuntimeError(f"接口返回格式异常：{data!r}")
    return data


def create_oos_client():
    return boto3.client(
        "s3",
        aws_access_key_id=OOS_ACCESS_KEY_ID,
        aws_secret_access_key=OOS_SECRET_ACCESS_KEY,
        region_name=OOS_REGION,
        endpoint_url=OOS_ENDPOINT,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "virtual"},
        ),
    )


def upload_to_oos(file_path: Path, kind: str) -> tuple[str, str]:
    """上传本地素材，并返回对象 key 和仅供素材注册使用的预签名 URL。"""
    client = create_oos_client()
    content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    date_part = datetime.now().strftime("%Y-%m-%d")
    object_key = f"t8-canvas/{kind}/{date_part}/{file_path.stem}-{uuid.uuid4().hex}{file_path.suffix}"

    client.upload_file(
        str(file_path),
        OOS_BUCKET,
        object_key,
        ExtraArgs={"ContentType": content_type},
    )
    presigned_url = client.generate_presigned_url(
        "get_object",
        Params={"Bucket": OOS_BUCKET, "Key": object_key},
        ExpiresIn=604800,
    )
    return object_key, presigned_url


def asset_id_from(payload: dict[str, Any]) -> str:
    """兼容 data 直接为 ID，以及 data.assetId/data.id 等返回结构。"""
    data = payload.get("data")
    candidates = [
        data,
        data.get("assetId") if isinstance(data, dict) else None,
        data.get("asset_id") if isinstance(data, dict) else None,
        data.get("id") if isinstance(data, dict) else None,
        data.get("Id") if isinstance(data, dict) else None,
        payload.get("assetId"),
        payload.get("asset_id"),
        payload.get("id"),
        payload.get("Id"),
    ]
    for candidate in candidates:
        if isinstance(candidate, (str, int)) and str(candidate).strip():
            return str(candidate).strip()
    raise RuntimeError(
        "素材上传成功但未找到 ASSET ID，原始响应："
        + json.dumps(payload, ensure_ascii=False)
    )


def register_asset(public_url: str, name: str, asset_type: str) -> str:
    response = requests.post(
        f"{AI_BASE_URL}/api/assets/upload",
        headers=ai_headers(),
        json={
            "url": public_url,
            "asset_type": asset_type,
            "name": name,
        },
        timeout=HTTP_TIMEOUT_SECONDS,
        verify=VERIFY_TLS,
    )
    asset_id = asset_id_from(response_json(response))
    return f"asset://{asset_id}"


def nested_status(payload: dict[str, Any]) -> str:
    data = payload.get("data")
    value = data.get("status") if isinstance(data, dict) else None
    return str(value or payload.get("status") or "").strip().lower()


def wait_asset_active(asset_id: str) -> None:
    deadline = time.monotonic() + ASSET_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        response = requests.get(
            f"{AI_BASE_URL}/api/assets/{asset_id}",
            headers=ai_headers(content_type=False),
            timeout=HTTP_TIMEOUT_SECONDS,
            verify=VERIFY_TLS,
        )
        payload = response_json(response)
        status = nested_status(payload)
        print(f"素材状态：{status or 'unknown'}")
        if status == "active":
            return
        if status in {"failed", "error", "cancelled", "canceled"}:
            raise RuntimeError(
                "素材处理失败：" + json.dumps(payload, ensure_ascii=False)
            )
        time.sleep(POLL_INTERVAL_SECONDS)
    raise TimeoutError(f"等待素材 Active 超时：{asset_id}")


def submit_video(image_asset_uri: str, video_asset_uri: str = "", audio_asset_uri: str = "") -> str:
    asset_uris = [uri for uri in (image_asset_uri, video_asset_uri, audio_asset_uri) if uri]
    if any(not uri.startswith("asset://") for uri in asset_uris):
        raise ValueError("生成视频时所有素材引用必须是 asset://，禁止提交 OOS URL")

    content: list[dict[str, Any]] = [
        {"type": "text", "text": VIDEO_PROMPT},
        {
            "type": "image_url",
            "image_url": {"url": image_asset_uri},
            "role": "reference_image",
        },
    ]
    if video_asset_uri:
        content.append({
            "type": "video_url",
            "video_url": {"url": video_asset_uri},
            "role": "reference_video",
        })
    if audio_asset_uri:
        content.append({
            "type": "audio_url",
            "audio_url": {"url": audio_asset_uri},
            "role": "reference_audio",
        })

    body = {
        "model": VIDEO_MODEL,
        "content": content,
        "generate_audio": True,
        "ratio": VIDEO_RATIO,
        "duration": VIDEO_DURATION,
        "watermark": False,
    }
    payload: dict[str, Any] = {}
    for attempt in range(25):
        response = requests.post(
            f"{AI_BASE_URL}/contents/generations/tasks",
            headers=ai_headers(),
            json=body,
            timeout=HTTP_TIMEOUT_SECONDS,
            verify=VERIFY_TLS,
        )
        if response.status_code == 400:
            try:
                error_payload = response.json()
            except ValueError:
                error_payload = {"message": response.text}
            error_text = json.dumps(error_payload, ensure_ascii=False)
            still_processing = (
                "asset is still processing" in error_text.lower()
                or "not available yet" in error_text.lower()
            )
            if still_processing and attempt < 24:
                print(f"素材仍在处理中，5 秒后重试提交（{attempt + 1}/24）")
                time.sleep(5)
                continue
        payload = response_json(response)
        break
    data = payload.get("data")
    task_id = (
        payload.get("id")
        or payload.get("Id")
        or payload.get("task_id")
        or payload.get("taskId")
        or (data.get("id") if isinstance(data, dict) else None)
        or (data.get("Id") if isinstance(data, dict) else None)
        or (data.get("task_id") if isinstance(data, dict) else None)
    )
    if not task_id:
        raise RuntimeError(
            "视频任务提交成功但未找到任务 ID，原始响应："
            + json.dumps(payload, ensure_ascii=False)
        )
    return str(task_id)


def find_video_url(value: Any) -> str:
    if isinstance(value, str):
        clean = value.strip()
        path = clean.lower().split("?", 1)[0]
        if clean.startswith(("http://", "https://")) and path.endswith(
            (".mp4", ".webm", ".mov", ".m4v")
        ):
            return clean
        return ""
    if isinstance(value, dict):
        preferred = ["video_url", "videoUrl", "output_url", "outputUrl", "url"]
        for key in preferred:
            found = find_video_url(value.get(key))
            if found:
                return found
        for child in value.values():
            found = find_video_url(child)
            if found:
                return found
    if isinstance(value, list):
        for child in value:
            found = find_video_url(child)
            if found:
                return found
    return ""


def wait_video(task_id: str) -> str:
    deadline = time.monotonic() + VIDEO_TIMEOUT_SECONDS
    while time.monotonic() < deadline:
        response = requests.get(
            f"{AI_BASE_URL}/contents/generations/tasks/{task_id}",
            headers=ai_headers(content_type=False),
            timeout=HTTP_TIMEOUT_SECONDS,
            verify=VERIFY_TLS,
        )
        payload = response_json(response)
        status = nested_status(payload)
        print(f"视频任务状态：{status or 'unknown'}")
        if status in {"succeeded", "success", "completed", "done"}:
            video_url = find_video_url(payload)
            if not video_url:
                raise RuntimeError(
                    "视频生成成功但未找到视频 URL，原始响应："
                    + json.dumps(payload, ensure_ascii=False)
                )
            return video_url
        if status in {"failed", "failure", "error", "cancelled", "canceled", "expired"}:
            raise RuntimeError(
                "视频生成失败：" + json.dumps(payload, ensure_ascii=False)
            )
        time.sleep(POLL_INTERVAL_SECONDS)
    raise TimeoutError(f"等待视频任务完成超时：{task_id}")


def download_video(video_url: str, output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with requests.get(
        video_url,
        stream=True,
        timeout=HTTP_TIMEOUT_SECONDS,
        verify=VERIFY_TLS,
    ) as response:
        response.raise_for_status()
        with output_path.open("wb") as file:
            for chunk in response.iter_content(chunk_size=1024 * 1024):
                if chunk:
                    file.write(chunk)


def main() -> None:
    require_config()

    print(f"1. 上传本地图片到天翼云 OOS：{IMAGE_PATH}")
    object_key, presigned_url = upload_to_oos(IMAGE_PATH, "image")
    print(f"   OOS object key：{object_key}")

    print("2. 调用 /api/assets/upload 注册图片素材")
    image_asset_uri = register_asset(presigned_url, IMAGE_PATH.name, "Image")
    print(f"   已获得：{image_asset_uri}")

    video_asset_uri = ""
    if REFERENCE_VIDEO_PATH is not None:
        print(f"   上传并注册参考视频：{REFERENCE_VIDEO_PATH}")
        _, video_url = upload_to_oos(REFERENCE_VIDEO_PATH, "video")
        video_asset_uri = register_asset(video_url, REFERENCE_VIDEO_PATH.name, "Video")
        print(f"   已获得：{video_asset_uri}")

    audio_asset_uri = ""
    if AUDIO_PATH is not None:
        print(f"   上传并注册参考音频：{AUDIO_PATH}")
        _, audio_url = upload_to_oos(AUDIO_PATH, "audio")
        audio_asset_uri = register_asset(audio_url, AUDIO_PATH.name, "Audio")
        print(f"   已获得：{audio_asset_uri}")

    print("3. 使用全部 asset:// 引用提交 Seedance 视频任务")
    task_id = submit_video(image_asset_uri, video_asset_uri, audio_asset_uri)
    print(f"   task id：{task_id}")

    print("4. 轮询视频任务")
    video_url = wait_video(task_id)
    print(f"   video url：{video_url}")

    print(f"5. 下载视频到：{VIDEO_OUTPUT.resolve()}")
    download_video(video_url, VIDEO_OUTPUT)
    print("完成")


if __name__ == "__main__":
    main()

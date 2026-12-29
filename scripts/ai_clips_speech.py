"""Optional speech provider. Audio stays on the worker unless explicitly enabled."""
import io
import json
import math
import urllib.request
import uuid
import wave


def transcribe(path, key, send=urllib.request.urlopen):
    words, lines = [], []
    with wave.open(path,"rb") as source:
        rate = source.getframerate()
        while source.tell() < source.getnframes():
            offset = source.tell()/rate
            frames = min(rate * 600, source.getnframes() - source.tell())
            raw = source.readframes(frames)
            if len(raw) != frames * source.getnchannels() * source.getsampwidth():
                raise ValueError("Incomplete audio chunk")
            audio = io.BytesIO()
            with wave.open(audio,"wb") as target:
                target.setparams(source.getparams())
                target.writeframes(raw)
            boundary = uuid.uuid4().hex
            parts = []
            def field(name, value, file=False):
                head = f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"'
                if file:
                    head += '; filename="audio.wav"\r\nContent-Type: audio/wav'
                parts.append((head + "\r\n\r\n").encode() + value + b"\r\n")
            field("model",b"whisper-large-v3-turbo")
            field("response_format",b"verbose_json")
            for granularity in (b"word",b"segment"):
                field("timestamp_granularities[]",granularity)
            field("file",audio.getvalue(),True)
            data = b"".join(parts) + f"--{boundary}--\r\n".encode()
            req = urllib.request.Request("https://api.groq.com/openai/v1/audio/transcriptions", data, headers={
                "Authorization":"Bearer "+key, "Content-Type":"multipart/form-data; boundary="+boundary})
            with send(req, timeout=90) as response:
                answer = json.load(response)
            if "words" not in answer or "segments" not in answer:
                raise ValueError("Missing timestamps")
            def bounds(item):
                start, end = float(item["start"]), float(item["end"])
                if not math.isfinite(start) or not math.isfinite(end):
                    raise ValueError("Invalid speech timestamp")
                return offset + max(0, start), offset + min(end, frames/rate)

            before = len(words), len(lines)
            for w in answer["words"]:
                start, end = bounds(w)
                word = w["word"].strip()
                if start < end and word:
                    words.append({"word": word, "start": start, "end": end})
            for seg in answer["segments"]:
                start, end = bounds(seg)
                text = seg["text"].strip()
                if start < end and text:
                    lines.append(f'[{start:.1f}s-{end:.1f}s] {text}')
            if answer.get("text", "").strip() or answer["segments"] or answer["words"]:
                if len(words) == before[0] or len(lines) == before[1]:
                    # The caller falls back to the local model for this recording.
                    raise ValueError("Missing usable speech timestamps")
    return words,lines

"""Optional speech provider. Audio stays on the worker unless explicitly enabled."""
import io
import json
import math
import os
import urllib.request
import uuid
import wave


def transcribe(path, key, send=urllib.request.urlopen):
    words, lines = [], []
    with wave.open(path,"rb") as source:
        rate = source.getframerate()
        while source.tell() < source.getnframes():
            offset = source.tell()/rate
            raw = source.readframes(rate * 600)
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
            for w in answer["words"]:
                start, end = offset+float(w["start"]), offset+float(w["end"])
                if math.isfinite(start) and math.isfinite(end) and start<end:
                    words.append({"word":w["word"].strip(),"start":start,"end":end})
            for seg in answer["segments"]:
                lines.append(f'[{offset+seg["start"]:.1f}s-{offset+seg["end"]:.1f}s] {seg["text"].strip()}')
    return words,lines

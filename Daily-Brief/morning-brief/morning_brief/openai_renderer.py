from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any


SYSTEM_PROMPT = """You write a short editorial note for a personal morning brief.

Rules:
- Use only the supplied JSON facts.
- Do not invent events, implications, numbers, or links.
- Write 2 short paragraphs totaling no more than 130 words.
- Lead with the most actionable or time-sensitive point, then connect at most two other useful signals.
- Avoid headings, bullet lists, greetings, generic advice, and assistant-style closing lines.
- Do not repeat every item; the deterministic dashboard contains the full detail.
"""


def render_with_openai(facts: dict[str, Any], model: str, api_key: str) -> str:
    text, _usage = render_summary_with_openai(facts, model, api_key)
    return text


def render_summary_with_openai(
    facts: dict[str, Any], model: str, api_key: str
) -> tuple[str, dict[str, Any]]:
    payload = {
        "model": model,
        "store": False,
        "reasoning": {"effort": "none"},
        "text": {"verbosity": "low"},
        "input": [
            {
                "role": "system",
                "content": [{"type": "input_text", "text": SYSTEM_PROMPT}],
            },
            {
                "role": "user",
                "content": [
                    {
                        "type": "input_text",
                        "text": "Write today's editorial note from these selected facts:\n\n"
                        + json.dumps(facts, indent=2, sort_keys=True),
                    }
                ],
            },
        ],
        "max_output_tokens": 500,
    }
    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=data,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"OpenAI API error {exc.code}") from exc
    except (OSError, ValueError) as exc:
        raise RuntimeError("OpenAI request failed") from exc

    try:
        text = extract_response_text(result)
    except (AttributeError, TypeError) as exc:
        raise RuntimeError("Invalid OpenAI response") from exc
    if not text:
        raise RuntimeError("OpenAI response did not contain output text")
    return text.strip(), result.get("usage", {})


def extract_response_text(result: dict[str, Any]) -> str:
    if isinstance(result.get("output_text"), str):
        return result["output_text"]

    parts: list[str] = []
    for item in result.get("output", []):
        for content in item.get("content", []):
            if content.get("type") == "output_text" and content.get("text"):
                parts.append(content["text"])
    return "\n".join(parts)

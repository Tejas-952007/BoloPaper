"""LaTeX and mathematical expression to spoken English translator.

Implements the MathReader formula-normalization stage (arXiv:2501.07088v2):
converts inline/display LaTeX and compiled Unicode math symbols into natural
spoken English so neural TTS engines read equations accurately.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

GREEK_MAP: dict[str, str] = {
    "alpha": "alpha",
    "beta": "beta",
    "gamma": "gamma",
    "delta": "delta",
    "epsilon": "epsilon",
    "varepsilon": "epsilon",
    "zeta": "zeta",
    "eta": "eta",
    "theta": "theta",
    "vartheta": "theta",
    "iota": "iota",
    "kappa": "kappa",
    "lambda": "lambda",
    "mu": "mu",
    "nu": "nu",
    "xi": "xi",
    "pi": "pi",
    "rho": "rho",
    "sigma": "sigma",
    "tau": "tau",
    "upsilon": "upsilon",
    "phi": "phi",
    "varphi": "phi",
    "chi": "chi",
    "psi": "psi",
    "omega": "omega",
    "Gamma": "capital gamma",
    "Delta": "capital delta",
    "Theta": "capital theta",
    "Lambda": "capital lambda",
    "Sigma": "capital sigma",
    "Phi": "capital phi",
    "Psi": "capital psi",
    "Omega": "capital omega",
}

UNICODE_MATH_MAP: dict[str, str] = {
    "α": " alpha ",
    "β": " beta ",
    "γ": " gamma ",
    "δ": " delta ",
    "ε": " epsilon ",
    "θ": " theta ",
    "λ": " lambda ",
    "μ": " mu ",
    "π": " pi ",
    "σ": " sigma ",
    "τ": " tau ",
    "φ": " phi ",
    "ω": " omega ",
    "Δ": " delta ",
    "Σ": " sum ",
    "Π": " product ",
    "Ω": " omega ",
    "∑": " the sum of ",
    "∏": " the product of ",
    "∫": " the integral of ",
    "√": " square root of ",
    "∞": " infinity ",
    "≈": " is approximately equal to ",
    "≠": " is not equal to ",
    "≤": " is less than or equal to ",
    "≥": " is greater than or equal to ",
    "±": " plus or minus ",
    "×": " times ",
    "÷": " divided by ",
    "·": " dot ",
    "∈": " in ",
    "∉": " not in ",
    "⊂": " is a subset of ",
    "∪": " union ",
    "∩": " intersection ",
    "∀": " for all ",
    "∃": " there exists ",
    "→": " approaches ",
    "⇒": " implies ",
    "⇔": " if and only if ",
    "∂": " partial ",
    "∇": " nabla ",
    "²": " squared",
    "³": " cubed",
    "−": " minus ",
    "∠": " angle ",
    "°": " degrees ",
    "△": " triangle ",
    "⊥": " is perpendicular to ",
    "∥": " is parallel to ",
    "≅": " is congruent to ",
    "∼": " is similar to ",
    "∴": " therefore ",
    "∵": " because ",
}

COMMAND_MAP: dict[str, str] = {
    r"\infty": " infinity ",
    r"\approx": " is approximately equal to ",
    r"\neq": " is not equal to ",
    r"\ne": " is not equal to ",
    r"\leq": " is less than or equal to ",
    r"\le": " is less than or equal to ",
    r"\geq": " is greater than or equal to ",
    r"\ge": " is greater than or equal to ",
    r"\pm": " plus or minus ",
    r"\times": " times ",
    r"\cdot": " times ",
    r"\div": " divided by ",
    r"\in": " in ",
    r"\notin": " not in ",
    r"\subset": " is a subset of ",
    r"\subseteq": " is a subset of or equal to ",
    r"\cup": " union ",
    r"\cap": " intersection ",
    r"\forall": " for all ",
    r"\exists": " there exists ",
    r"\rightarrow": " approaches ",
    r"\to": " approaches ",
    r"\Rightarrow": " implies ",
    r"\Leftrightarrow": " if and only if ",
    r"\partial": " partial ",
    r"\nabla": " gradient ",
    r"\sin": " sine of ",
    r"\cos": " cosine of ",
    r"\tan": " tangent of ",
    r"\log": " log of ",
    r"\ln": " natural log of ",
    r"\exp": " exponential of ",
    r"\max": " max of ",
    r"\min": " min of ",
    r"\arg": " arg ",
    r"\det": " determinant of ",
    r"\lim": " the limit ",
    r"\sum": " the sum ",
    r"\prod": " the product ",
    r"\int": " the integral ",
    r"\left": "",
    r"\right": "",
    r"\,": " ",
    r"\:": " ",
    r"\;": " ",
    r"\quad": " ",
    r"\qquad": " ",
}

MATH_TOKEN_RE = re.compile(
    r"(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))"
)
INLINE_MATH_HINT_RE = re.compile(
    r"(?:[A-Za-z]\s*[=<>≤≥≠≈]\s*[A-Za-z0-9\\(]|"
    r"\\(?:frac|sqrt|sum|int|sin|cos|tan|log|alpha|beta|theta|pi|sigma)\b|"
    r"[∑∫√∞≤≥≠≈±×÷→⇒])"
)


@dataclass
class TranslatedSegment:
    kind: str  # "text" or "math"
    original: str
    spoken: str


def _replace_frac(expr: str) -> str:
    pattern = re.compile(r"\\frac\{([^{}]+)\}\{([^{}]+)\}")
    while pattern.search(expr):
        expr = pattern.sub(r" \1 over \2 ", expr)
    return expr


def _replace_sqrt(expr: str) -> str:
    expr = re.sub(r"\\sqrt\[([^{}]+)\]\{([^{}]+)\}", r" the \1th root of \2 ", expr)
    pattern = re.compile(r"\\sqrt\{([^{}]+)\}")
    while pattern.search(expr):
        expr = pattern.sub(r" the square root of \1 ", expr)
    return expr


def _replace_scripts(expr: str) -> str:
    # Superscripts
    expr = re.sub(r"\^\{2\}|\^2\b", " squared ", expr)
    expr = re.sub(r"\^\{3\}|\^3\b", " cubed ", expr)
    expr = re.sub(r"\^\{([^{}]+)\}", r" to the power of \1 ", expr)
    expr = re.sub(r"\^([A-Za-z0-9])", r" to the power of \1 ", expr)
    # Subscripts
    expr = re.sub(r"_\{([^{}]+)\}", r" sub \1 ", expr)
    expr = re.sub(r"_([A-Za-z0-9])", r" sub \1 ", expr)
    return expr


def latex_to_spoken(raw_expr: str) -> str:
    """Convert a single LaTeX or Unicode math expression into spoken English."""
    expr = raw_expr.strip()
    for wrapper in ("$$", "$", r"\[", r"\]", r"\(", r"\)"):
        if expr.startswith(wrapper):
            expr = expr[len(wrapper) :]
        if expr.endswith(wrapper):
            expr = expr[: -len(wrapper)]
    expr = expr.strip()

    # Handle \sum_{a}^{b} and \int_{a}^{b} before generic script replacement
    expr = re.sub(
        r"\\sum_\{([^{}]+)\}\^\{([^{}]+)\}",
        r" the sum from \1 to \2 of ",
        expr,
    )
    expr = re.sub(
        r"\\int_\{([^{}]+)\}\^\{([^{}]+)\}",
        r" the integral from \1 to \2 of ",
        expr,
    )
    expr = re.sub(
        r"\\lim_\{([^{}]+)\}",
        r" the limit as \1 of ",
        expr,
    )

    # Unwrap \text{...}, \mathrm{...}, \mathbf{...}, \mathbb{...}
    expr = re.sub(r"\\(?:text|mathrm|mathbf|mathbb|mathcal)\{([^{}]+)\}", r" \1 ", expr)

    for _ in range(10):
        updated = _replace_sqrt(_replace_frac(expr))
        if updated == expr:
            break
        expr = updated

    # Space out compact exponent variables like e^{ix} -> e^{i x}
    def _split_compact_vars(match: re.Match[str]) -> str:
        inner = match.group(1)
        if re.fullmatch(r"[a-zA-Z]{2,3}", inner) and inner not in GREEK_MAP:
            return "^{" + " ".join(inner) + "}"
        return match.group(0)

    expr = re.sub(r"\^\{([A-Za-z]{2,3})\}", _split_compact_vars, expr)
    expr = _replace_scripts(expr)

    for cmd, spoken in sorted(COMMAND_MAP.items(), key=lambda kv: len(kv[0]), reverse=True):
        expr = re.sub(re.escape(cmd) + r"(?![A-Za-z])", spoken, expr)

    for greek, spoken in GREEK_MAP.items():
        expr = re.sub(rf"\\{greek}\b", f" {spoken} ", expr)

    for sym, spoken in UNICODE_MATH_MAP.items():
        expr = expr.replace(sym, spoken)

    # Operators
    expr = expr.replace("=", " equals ")
    expr = expr.replace("+", " plus ")
    expr = re.sub(r"(?<!\w)-", " minus ", expr)
    expr = expr.replace("*", " times ")
    expr = expr.replace("/", " over ")
    expr = expr.replace("(", " ").replace(")", " ")
    expr = expr.replace("{", " ").replace("}", " ")
    expr = expr.replace("\\", " ")

    # Clean whitespace
    expr = re.sub(r"\s+", " ", expr).strip()
    return expr


def translate_text_with_math(text: str) -> tuple[str, list[TranslatedSegment]]:
    """Translate mixed prose + LaTeX/math text into spoken English + segments."""
    segments: list[TranslatedSegment] = []
    parts = MATH_TOKEN_RE.split(text)

    if len(parts) > 1:
        for part in parts:
            if not part:
                continue
            if MATH_TOKEN_RE.fullmatch(part):
                spoken = latex_to_spoken(part)
                segments.append(
                    TranslatedSegment(kind="math", original=part.strip(), spoken=spoken)
                )
            else:
                # Also normalize stray Unicode math symbols inside prose
                cleaned = part
                for sym, rep in UNICODE_MATH_MAP.items():
                    cleaned = cleaned.replace(sym, rep)
                cleaned = re.sub(r"\s+", " ", cleaned).strip()
                if cleaned:
                    segments.append(
                        TranslatedSegment(kind="text", original=part.strip(), spoken=cleaned)
                    )
    else:
        # Sentence-level fallback for compiled PDF text without $...$ delimiters
        sentences = re.split(r"(?<=[.!?])\s+", text.strip())
        for sent in sentences:
            if not sent.strip():
                continue
            if INLINE_MATH_HINT_RE.search(sent):
                spoken = latex_to_spoken(sent)
                segments.append(
                    TranslatedSegment(kind="math", original=sent.strip(), spoken=spoken)
                )
            else:
                cleaned = re.sub(r"\s+", " ", sent).strip()
                segments.append(
                    TranslatedSegment(kind="text", original=sent.strip(), spoken=cleaned)
                )

    full_spoken = " ".join(seg.spoken for seg in segments if seg.spoken).strip()
    return full_spoken, segments


def simulate_naive_reader(text: str) -> str:
    """Simulate how traditional TTS readers mangle raw LaTeX/math symbols."""
    naive = re.sub(r"\\(?:frac|sqrt|sum|int|lim|left|right)\b", " ", text)
    naive = re.sub(r"[\\${}^_]", "", naive)
    naive = re.sub(r"\s+", " ", naive).strip()
    return naive


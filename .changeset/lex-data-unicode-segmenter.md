---
'@atproto/lex-data': patch
---

Update `unicode-segmenter` to `^0.17.3`. Its `countGraphemes` no longer allocates a segment object per grapheme, so the `graphemeLenPonyfill` fallback (used where `Intl.Segmenter` is unavailable, such as Hermes in React Native) is several times faster.

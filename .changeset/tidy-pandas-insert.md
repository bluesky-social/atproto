---
"@atproto/api": patch
---

Fix `RichText.insert()` shifting facet byte offsets by the UTF-16 length of the inserted text instead of its UTF-8 byte length, which corrupted facet spans when inserting multibyte characters.

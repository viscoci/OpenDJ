---
'@opendj/lyrics': minor
'@opendj/backend': patch
---

Lyrics lookups no longer go permanently blank after a transient LRCLIB failure. `LrclibAdapter.getBestMatch` retries 503/429 (honouring `Retry-After`, capped at 3s), throws `LyricsProviderError` on network/5xx/bad-JSON failures instead of returning `null`, and falls back to LRCLIB `/search` with a cleaned title (`cleanTrackTitle`) and primary artist when the exact `/get` misses. `LyricsLookupService` negative-caches only definitive misses, expires those rows after 7 days, and returns the `lyrics_cache` row id as the document id so feedback attaches on first lookups.

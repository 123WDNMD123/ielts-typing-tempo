/* The typing engine.  UI-agnostic: it owns text position, scoring, timing,
   per-key statistics and the wrong-word set; the session view only paints it.

   Scoring contract (shared by every mode):
   - correct characters are NET input: backspace removes what it added;
   - errors are keystrokes that did not match, never re-counted after backspace;
   - WPM = correct chars / 5 / minutes, measured on active time only;
   - the clock starts on the first valid printable key, never on button press. */

const PUNCT = ".,;:!?'\"()[]—–";

export class TypingEngine {
  constructor(options) {
    const opts = options || {};
    this.mode = opts.mode === "text" ? "text" : "words";
    this.tokens = opts.tokens || [];
    this.text = String(opts.text || "").replace(/\s+/g, " ").trim();
    this.cards = Boolean(opts.cards);
    this.ignoreCase = opts.ignoreCase !== false;
    this.skipPunct = opts.skipPunct !== false;
    this.durationSec = Number(opts.durationSec) || 0;
    this.label = opts.label || "";

    this.state = "ready";
    this.started = false;
    this.startedAt = 0;
    this.pausedAt = 0;
    this.pausedTotal = 0;
    this.finishedAt = 0;

    this.correct = 0;
    this.errors = 0;
    this.skipped = 0;
    this.autoSkipped = 0;
    this.keystrokes = 0;

    this.wordIndex = 0;
    this.pos = 0;
    this.awaitingAdvance = false;
    this.wordErrors = new Set();
    this.mistakeWords = new Set();
    this.keyStats = {};

    this.textStatus = [];
    this.textAuto = [];
    this.finished = false;
    this.finishReason = "";
    this._onUpdate = opts.onUpdate || null;
    this._onWord = opts.onWord || null;
    this._onFinish = opts.onFinish || null;
    this._onKey = opts.onKey || null;
    this._onCharState = opts.onCharState || null;
    this._buildTextStatus();
  }

  _buildTextStatus() {
    if (this.mode !== "text") return;
    this.textStatus = new Array(this.text.length).fill(0);
    this.textAuto = new Array(this.text.length).fill(false);
  }

  get total() {
    return this.mode === "text" ? this.text.length : this.tokens.length;
  }

  get currentToken() {
    return this.mode === "words" ? this.tokens[this.wordIndex] || null : null;
  }

  get currentWord() {
    const token = this.currentToken;
    if (!token) return "";
    return typeof token === "string" ? token : token.w || "";
  }

  get targetChar() {
    if (this.mode === "text") return this.text[this.pos] || "";
    const word = this.currentWord;
    return word[this.pos] || "";
  }

  get isDone() {
    return this.finished;
  }

  get elapsedMs() {
    if (!this.started) return 0;
    const now = this.pausedAt || (this.finishedAt || performance.now());
    return Math.max(0, now - this.startedAt - this.pausedTotal);
  }

  get progress() {
    if (this.mode === "text") {
      return this.text.length ? this.pos / this.text.length : 0;
    }
    if (!this.tokens.length) return 1;
    const word = this.currentWord.length || 1;
    return Math.min(1, (this.wordIndex + this.pos / word) / this.tokens.length);
  }

  get wpm() {
    const minutes = Math.max(1 / 60, this.elapsedMs / 60000);
    return Math.max(0, this.correct / 5 / minutes);
  }

  get accuracy() {
    const total = this.correct + this.errors;
    return total ? (this.correct / total) * 100 : 100;
  }

  get remainingSec() {
    if (!this.durationSec) return 0;
    return Math.max(0, this.durationSec - this.elapsedMs / 1000);
  }

  snapshot() {
    return {
      state: this.state,
      mode: this.mode,
      index: this.wordIndex,
      pos: this.pos,
      correct: this.correct,
      errors: this.errors,
      skipped: this.skipped,
      autoSkipped: this.autoSkipped,
      elapsed: Math.round(this.elapsedMs / 100) / 10,
      wpm: Math.round(this.wpm * 10) / 10,
      accuracy: Math.round(this.accuracy * 10) / 10,
      progress: this.progress,
      remaining: Math.round(this.remainingSec * 10) / 10,
      awaitingAdvance: this.awaitingAdvance,
      currentWord: this.currentWord,
      total: this.total,
      finished: this.finished,
    };
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.startedAt = performance.now();
    this.state = "running";
    this._notify();
  }

  pause() {
    if (this.state !== "running" || !this.started) return;
    this.state = "paused";
    this.pausedAt = performance.now();
    this._notify();
  }

  resume() {
    if (this.state !== "paused") return;
    if (this.pausedAt) this.pausedTotal += performance.now() - this.pausedAt;
    this.pausedAt = 0;
    this.state = "running";
    this._notify();
  }

  tick() {
    if (this.state !== "running") return;
    if (this.durationSec && this.elapsedMs >= this.durationSec * 1000) {
      this.finish("time");
    }
  }

  /** Main key entry.  Returns one of: ignored | correct | error | word | advance |
      skip | done | paused.  The session view uses the code for sound & effects. */
  press(key) {
    if (typeof key !== "string" || key.length !== 1) return "ignored";
    if (this.finished || this.state === "paused") return "ignored";
    if (!this.started) this.start();

    if (this.awaitingAdvance) {
      if (key === " " || key === "\n") return this.advance();
      return "ignored";
    }

    if (this.mode === "words") return this._pressWord(key);
    return this._pressText(key);
  }

  _pressWord(key) {
    const token = this.currentToken;
    if (!token) return "ignored";
    const target = this.currentWord;
    if (!target.length) return this.advance();
    if (this.pos >= target.length) {
      return this.advance();
    }
    const expected = target[this.pos];
    this._trackKey(expected, key);
    if (this._matches(key, expected)) {
      this.pos += 1;
      this.correct += 1;
      this.keystrokes += 1;
      this._sound(key, true);
      if (this._onCharState) this._onCharState({ ok: true, index: this.pos - 1, wordIndex: this.wordIndex, mode: "words" });
      if (this.pos >= target.length) {
        this.wordErrors.forEach((w) => this.mistakeWords.add(w));
        this.wordErrors.clear();
        this.awaitingAdvance = true;
        if (this._onWord) this._onWord(token, this.wordIndex);
        if (!this.cards) {
          this.awaitingAdvance = false;
          const advanced = this._nextWord();
          if (!advanced) return "done";
          this._notify();
          return "word";
        }
        this._notify();
        return "word";
      }
      this._notify();
      return "correct";
    }
    this.errors += 1;
    this.keystrokes += 1;
    this.wordErrors.add(this.currentWord);
    this._sound(key, false);
    if (this._onCharState) this._onCharState({ ok: false, index: this.pos, wordIndex: this.wordIndex, mode: "words" });
    this._notify();
    return "error";
  }

  _pressText(key) {
    let expected = this.text[this.pos];
    if (this.pos >= this.text.length) {
      this.finish("complete");
      return "done";
    }
    if (this.skipPunct) {
      while (this.pos < this.text.length && PUNCT.includes(this.text[this.pos]) && key !== this.text[this.pos]) {
        this.correct += 1;
        this.autoSkipped += 1;
        this.textStatus[this.pos] = 1;
        this.textAuto[this.pos] = true;
        this.pos += 1;
      }
      expected = this.text[this.pos];
      if (this.pos >= this.text.length) {
        this.finish("complete");
        return "done";
      }
    }
    this._trackKey(expected, key);
    if (this._matches(key, expected)) {
      this.textStatus[this.pos] = 1;
      this.pos += 1;
      this.correct += 1;
      this.keystrokes += 1;
      this._sound(key, true);
      if (this._onCharState) this._onCharState({ ok: true, index: this.pos - 1, mode: "text" });
      if (this.pos >= this.text.length) {
        this.finish("complete");
        return "done";
      }
      this._notify();
      return "correct";
    }
    this.errors += 1;
    this.keystrokes += 1;
    this._sound(key, false);
    if (this._onCharState) this._onCharState({ ok: false, index: this.pos, mode: "text" });
    this._notify();
    return "error";
  }

  backspace() {
    if (this.finished || this.state === "paused") return "ignored";
    if (this.mode === "words") {
      if (this.awaitingAdvance) return "ignored";
      if (this.pos > 0) {
        this.pos -= 1;
        this.correct = Math.max(0, this.correct - 1);
        this._notify();
        return "back";
      }
      return "ignored";
    }
    if (this.pos > 0) {
      this.pos -= 1;
      this.correct = Math.max(0, this.correct - (this.textStatus[this.pos] ? 1 : 0));
      if (this.textAuto[this.pos]) this.autoSkipped = Math.max(0, this.autoSkipped - 1);
      this.textStatus[this.pos] = 0;
      this.textAuto[this.pos] = false;
      this._notify();
      return "back";
    }
    return "ignored";
  }

  advance() {
    if (this.mode !== "words") return "ignored";
    if (!this.awaitingAdvance && this.pos < this.currentWord.length) return "ignored";
    this.awaitingAdvance = false;
    if (this.pos >= this.currentWord.length) {
      const moved = this._nextWord();
      if (!moved) {
        this.finish("complete");
        return "done";
      }
      this._notify();
      return "advance";
    }
    return "ignored";
  }

  _nextWord() {
    this.wordIndex += 1;
    this.pos = 0;
    if (this.wordIndex >= this.tokens.length) {
      this.finish("complete");
      return false;
    }
    return true;
  }

  skip() {
    if (this.finished || this.mode !== "words") return "ignored";
    if (this.wordIndex >= this.tokens.length) return "ignored";
    this.skipped += 1;
    this.awaitingAdvance = false;
    const moved = this._nextWord();
    if (!moved) return "done";
    this._notify();
    return "skip";
  }

  finish(reason) {
    if (this.finished) return;
    this.finished = true;
    this.finishReason = reason || "complete";
    this.finishedAt = performance.now();
    if (this.pausedAt) this.pausedTotal += this.finishedAt - this.pausedAt;
    this.pausedAt = this.finishedAt;
    this.state = "finished";
    const stats = {
      mode: this.mode,
      label: this.label,
      reason: this.finishReason,
      wpm: Math.round(this.wpm * 10) / 10,
      accuracy: Math.round(this.accuracy * 10) / 10,
      correct: this.correct,
      errors: this.errors,
      skipped: this.skipped,
      autoSkipped: this.autoSkipped,
      keystrokes: this.keystrokes,
      secs: Math.max(1, Math.round(this.elapsedMs / 1000)),
      elapsedMs: Math.round(this.elapsedMs),
      keyStats: this.getKeyStats(),
      mistakeWords: Array.from(this.mistakeWords),
      total: this.total,
    };
    this._notify();
    if (this._onFinish) this._onFinish(stats);
  }

  _matches(key, expected) {
    if (expected === undefined) return false;
    if (this.ignoreCase) return key.toLowerCase() === String(expected).toLowerCase();
    return key === expected;
  }

  _trackKey(expected, key) {
    if (!expected || expected.length !== 1) return;
    const ch = expected;
    if (!/^[\x20-\x7e]$/.test(ch)) return;
    if (!this.keyStats[ch]) this.keyStats[ch] = { errs: 0, hits: 0 };
    this.keyStats[ch].hits += 1;
    if (!this._matches(key, expected)) this.keyStats[ch].errs += 1;
  }

  _sound(key, ok) {
    if (this._onKey) this._onKey(ok, key);
  }

  _notify() {
    if (this._onUpdate) this._onUpdate(this.snapshot());
  }

  getKeyStats() {
    const out = {};
    for (const [ch, pair] of Object.entries(this.keyStats)) {
      out[ch] = [pair.errs, pair.hits];
    }
    return out;
  }
}

export function isPunctuation(ch) {
  return PUNCT.includes(ch);
}

import type { Ref } from "vue";

interface SubtitleTypistOptions {
  line: Ref<string>;
  letters: Ref<string[]>;
  visible: Ref<number>;
  paused: Ref<boolean>;
  variants: Ref<string[]>;
  active: Ref<boolean>;
  engaged: Ref<boolean>;
  reduced: () => boolean;
}

const READ_MS = 3200;
const LINE_GAP_MS = 320;
const WORD_PAUSE_MS = 44;
const CLAUSE_PAUSE_MS = 170;
const SENTENCE_PAUSE_MS = 240;

/**
 * Run the subtitle type/delete cycle against reactive refs without owning component state.
 * 在响应式 ref 上运行副标题的打字与删除周期，自身不持有组件状态。
 */
export class SubtitleTypist {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private erasing = false;

  constructor(private readonly options: SubtitleTypistOptions) {}

  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(callback: () => void, delay: number) {
    this.stop();
    this.timer = setTimeout(callback, delay);
  }

  private length() {
    return this.options.letters.value.length;
  }

  private letterDelay() {
    return Math.max(46, Math.min(64, 3400 / this.length()));
  }

  private selectLine() {
    const choices = this.options.variants.value.filter(
      (candidate) => candidate !== this.options.line.value,
    );
    this.options.line.value =
      choices[Math.floor(Math.random() * choices.length)] ?? this.options.line.value;
  }

  private typeNext = () => {
    const { letters, visible, paused, engaged } = this.options;
    this.erasing = false;
    paused.value = false;
    visible.value += 1;
    if (visible.value >= this.length()) {
      paused.value = true;
      if (!engaged.value) this.schedule(this.deleteNext, READ_MS);
      return;
    }
    const previous = letters.value[visible.value - 1] ?? "";
    const pause = /[。.!！?？]/u.test(previous)
      ? SENTENCE_PAUSE_MS
      : /[，,；;：:、]/u.test(previous)
        ? CLAUSE_PAUSE_MS
        : previous === " "
          ? WORD_PAUSE_MS
          : 0;
    this.schedule(this.typeNext, this.letterDelay() + pause);
  };

  private deleteNext = () => {
    const { visible, paused } = this.options;
    this.erasing = true;
    paused.value = false;
    visible.value -= 1;
    if (visible.value === 0) {
      paused.value = true;
      this.schedule(() => {
        this.selectLine();
        this.typeNext();
      }, LINE_GAP_MS);
      return;
    }
    this.schedule(this.deleteNext, Math.max(21, Math.min(29, 1250 / this.length())));
  };

  restart = () => {
    const { active, line, visible, paused, variants } = this.options;
    this.stop();
    this.erasing = false;
    paused.value = true;
    if (!active.value) {
      line.value = variants.value[0] ?? "";
      visible.value = 0;
      return;
    }
    if (this.options.reduced()) {
      visible.value = this.length();
      return;
    }
    line.value = variants.value[0] ?? "";
    visible.value = 0;
    this.schedule(this.typeNext, this.letterDelay());
  };

  engage = () => {
    const { active, visible, paused } = this.options;
    if (!active.value) return;
    if (visible.value >= this.length()) {
      this.stop();
      paused.value = true;
      return;
    }
    if (this.erasing) this.schedule(this.typeNext, this.letterDelay());
  };

  release = () => {
    const { active, visible } = this.options;
    if (active.value && !this.options.reduced() && visible.value >= this.length()) {
      this.schedule(this.deleteNext, READ_MS);
    }
  };

  reset = () => {
    const { line, variants } = this.options;
    line.value = variants.value[0] ?? "";
    this.restart();
  };

  dispose = () => {
    this.stop();
  };
}

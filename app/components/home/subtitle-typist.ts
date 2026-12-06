import type { Ref } from "vue";
import { HERO_TYPING } from "~/features/intro/core/timing";
import { INTRO_READING_UNIT_MS } from "~/utils/motion";

interface SubtitleTypistOptions {
  line: Ref<string>;
  visible: Ref<number>;
  paused: Ref<boolean>;
  variants: Ref<string[]>;
  active: Ref<boolean>;
  engaged: Ref<boolean>;
  reduced: () => boolean;
}

/**
 * Run the subtitle type/delete cycle against reactive refs without owning component state.
 * 在响应式 ref 上运行副标题的打字与删除周期，自身不持有组件状态。
 */
export class SubtitleTypist {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: SubtitleTypistOptions) {}

  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(callback: () => void, factor: number) {
    this.stop();
    this.timer = setTimeout(callback, INTRO_READING_UNIT_MS * factor);
  }

  private length() {
    return Array.from(this.options.line.value).length;
  }

  private selectLine() {
    const choices = this.options.variants.value.filter(
      (candidate) => candidate !== this.options.line.value,
    );
    this.options.line.value =
      choices[Math.floor(Math.random() * choices.length)] ?? this.options.line.value;
  }

  private typeNext = () => {
    const { line, visible, paused, engaged } = this.options;
    paused.value = false;
    visible.value += 1;
    if (visible.value >= this.length()) {
      paused.value = true;
      if (engaged.value) {
        this.timer = undefined;
        return;
      }
      this.schedule(this.deleteNext, HERO_TYPING.hold);
      return;
    }
    const previous = Array.from(line.value)[visible.value - 1] ?? "";
    this.schedule(
      this.typeNext,
      /[，,]/.test(previous) ? HERO_TYPING.punctuation : HERO_TYPING.letter,
    );
  };

  private deleteNext = () => {
    const { visible, paused, engaged } = this.options;
    if (engaged.value) {
      this.schedule(this.typeNext, HERO_TYPING.letter);
      return;
    }
    paused.value = false;
    visible.value -= 1;
    if (visible.value === 0) {
      paused.value = true;
      this.schedule(() => {
        if (!engaged.value) this.selectLine();
        this.typeNext();
      }, HERO_TYPING.nextSentence);
      return;
    }
    this.schedule(this.deleteNext, HERO_TYPING.erase);
  };

  restart = () => {
    const { active, line, visible, paused, variants, engaged } = this.options;
    this.stop();
    paused.value = true;
    if (!active.value) {
      line.value = variants.value[0] ?? "";
      visible.value = 0;
      return;
    }
    if (engaged.value || this.options.reduced()) {
      visible.value = this.length();
      return;
    }
    line.value = variants.value[0] ?? "";
    visible.value = 0;
    this.schedule(this.typeNext, HERO_TYPING.letter);
  };

  engage = () => {
    const { active, visible, paused } = this.options;
    if (!active.value) return;
    if (visible.value >= this.length()) {
      this.stop();
      paused.value = true;
      return;
    }
    if (this.timer === undefined) this.schedule(this.typeNext, HERO_TYPING.letter);
  };

  release = () => {
    const { active, visible, paused, engaged } = this.options;
    if (!active.value || engaged.value || this.options.reduced()) return;
    if (visible.value >= this.length()) {
      this.stop();
      paused.value = true;
      this.schedule(this.deleteNext, HERO_TYPING.hold);
    } else if (this.timer === undefined) {
      this.schedule(this.typeNext, HERO_TYPING.letter);
    }
  };

  reset = () => {
    const { active, line, visible, paused, variants, engaged } = this.options;
    this.stop();
    line.value = variants.value[0] ?? "";
    visible.value = 0;
    paused.value = true;
    if (active.value && !engaged.value && !this.options.reduced()) {
      this.schedule(this.typeNext, HERO_TYPING.letter);
    }
  };

  dispose = () => {
    this.stop();
  };
}

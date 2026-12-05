---
name: conventional-commits
description: 按组织 Conventional Commits 规范暂存一次改动的相关文件并生成提交信息。用于准备提交、判断 type 与 scope、排除无关改动、检查暂存内容和核对验证依据。关键词：commit message, conventional commits, 提交信息, 暂存, staging.
---

# 提交信息与暂存

## 何时使用

- 用户要求准备、审查或执行一次提交。
- 需要判断哪些改动属于同一提交，哪些改动应留在工作区。
- 需要把改动整理为符合组织规范的 commit message。

## 事实来源

- 类型表、提交格式与破坏性变更规则：组织 [Git Commit Message 规范](https://github.com/XAUFE-CA/.github/blob/main/COLLABORATION.md#4-git-commit-message-规范)。类型与格式以该文为唯一维护处，本技能不复制。
- 提交授权与工作区保护：根 `AGENTS.md` 的“修改流程”和“文档与交付”。未经明确请求不执行 commit、push、rebase 或修改历史。
- 验证矩阵与交付内容：根 `AGENTS.md` 的“格式、规模阈值与验证”。
- 过程材料与技能规则：`.agents/AGENTS.md`。

## 流程

1. 检查工作区。执行 `git status --short`，区分本次任务的改动、其他未提交改动与未跟踪文件。保留后两者，不暂存、不覆盖。
2. 确定范围。只暂存服务于同一提交目标的文件。同一文件混有其他目标的改动时，用 `git add -p` 只暂存本次的行，或先说明无法拆分的原因。
3. 排除敏感内容。不暂存凭据、Cookie、私钥、个人隐私、环境文件与构建产物。
4. 暂存并核对。执行 `git add -- <路径>`，再执行 `git diff --cached --stat` 与 `git diff --cached`，确认文件清单和内容都属于本次目标。
5. 选择 type 与 scope。打开组织规范的类型表，按实际变更选择，不自行发明类型。scope 写受影响模块，本仓库已使用 `deps`、`ui`、`intro`、`terminal`、`auth`、`footer`、`context-menu`、`site`、`portal`、`backend`、`ci`、`docs`。跨模块或全仓库维护可省略 scope。
6. 写 description。与本仓库现有提交一致使用英文，祈使语气，写具体对象与动作，首字母小写，不加句号。避免 `update`、`fix bug`、`misc` 等无法识别目的的表述。
7. 写正文（可选）。说明改动原因、影响范围和可核对的验证结果。只写实际执行过的命令与结果，失败与未覆盖项照实说明。不复述 diff 已能看出的逐文件流水。
8. 标注破坏性变更。有兼容性影响时在标题行 type/scope 后加 `!`，并在 footer 写 `BREAKING CHANGE:` 与迁移方式。
9. 交付。先给出暂存文件清单、完整 commit message 和未暂存的既有改动。未获得明确提交授权时停在此步。
10. 获得提交授权后提交。提交后报告 commit SHA、使用的 message 与复验结果。不擅自 amend、rebase、force push。

实质性的 AI 参与按组织规范第 2 点在 PR 中披露，由人类负责人核对并承担提交内容责任。不把 AI 署名写入 commit message 代替披露。

## 输出

- 暂存文件表：文件名与本提交中的职责。
- commit message 代码块：可直接使用，不加解释性前缀。
- 未暂存说明：列出属于其他目标的既有改动。
- 验证结果：命令与结果，未执行的项目写明原因。

## 自检

- [ ] 暂存区只包含本次目标的文件与行。
- [ ] type 取自组织规范，scope 指向实际模块。
- [ ] description 具体、可识别目的，无禁用词。
- [ ] 破坏性变更已用 `!` 与 `BREAKING CHANGE` 标注。
- [ ] 消息中的验证结果均已实际执行。
- [ ] 未暂存凭据、环境文件、构建产物或无关改动。
- [ ] 未在未授权时执行 commit、push、rebase 或修改历史。

## 资源

- `assets/commit-message.template.md`：提交信息骨架。

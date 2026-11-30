# Bonus：Language Refinement 评分台

用同一份数学材料比较不同的翻译与润色输出。在匿名评分阶段先看文本、记录评分，再比较结果。在测试方案里可以载入当前项目的 Language Refinement Skill，也可以粘贴自定义提示。评分台与学习网站各自运行。

需要 Node.js 22.12 或更新版本，以及与 `package.json` 匹配的 pnpm。从仓库根目录执行：

```sh
cd bonus/language-refinement-scoreboard
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

在浏览器打开 [评分台](http://127.0.0.1:4174/)。使用模型生成时，在评分台配置自己的 ChatECNU 令牌。

`pnpm test` 检查本机接口逻辑，`pnpm validate` 检查构建结果和内置 Skill。修改主项目的 Skill 后，重新执行 `pnpm build` 并重启评分台，预设才会更新。

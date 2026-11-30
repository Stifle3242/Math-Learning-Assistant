# Math Learning Assistant — Routing Tests

**Version:** 1.1  
**Purpose:** Evaluate task identification, Skill selection, and Skill coordination using the user's actual historical mathematics-learning requests.

## 1. Test Instructions

Use the original user messages and, whenever available, their original textbook excerpts, images, and surrounding conversation context.

For each test case:

1. Submit the historical user request to Math Learning Assistant.
2. Enable routing debug mode.
3. Record the selected Skills and their execution order.
4. Compare the result with the expected routing.
5. Record unnecessary Skill invocation, missing Skills, or incorrect task interpretation.

Historical prompts should be preserved as closely as possible.

Some multi-turn cases combine actual messages from the same historical conversation. These are explicitly identified as reconstructed test sequences.

These tests evaluate routing decisions, not the mathematical correctness of the final answers.

---

## 2. Single-Skill Routing Tests

### R01 — English Mathematical Textbook Translation

**Historical source:** Simmons, Ordinary Differential Equations, Section 9.

**Input:**

Translate Simmons’s Section 9, *Integrating Factors*, sentence by sentence, with English and Chinese side by side.

**Expected routing:**

- Primary: Math Translation
- Secondary: None
- Language Refinement: Optional, only if it materially improves the translation.

**Failure conditions:**

- Selecting Concept Explanation instead of Math Translation.
- Adding an unsolicited mathematical lecture.
- Summarizing instead of translating sentence by sentence.

### R02 — Translation Without Explanation

**Historical source:** User's previous request for English mathematical textbook translation.

**Input:**

逐句翻译，我想培养阅读英文教材的能力，不用讲解。

**Expected routing:**

- Primary: Math Translation
- Secondary: None

**Failure conditions:**

- Invoking Concept Explanation.
- Adding explanations, examples, or summaries that were not requested.
- Omitting parts of the original text.

### R03 — Chinese Mathematical Textbook Refinement

**Historical source:** Previous invocation of the Chinese mathematical textbook reading/refinement Skill.

**Input:**

@中文数学教材阅读整理

Attach the original Chinese mathematical textbook images.

**Expected routing:**

- Primary: Language Refinement
- Secondary: None

**Failure conditions:**

- Selecting Math Translation.
- Changing mathematical definitions or theorems.
- Adding unsupported mathematical results.

### R04 — Understanding a Mathematical Concept

**Historical source:** Abstract Algebra tutoring conversation.

**Input:**

这里的生成元是不是就是数论中的原根。帮我复习一下原根的知识点。

**Expected routing:**

- Primary: Concept Explanation
- Secondary: None
- Course Context: Yes, if available.

**Failure conditions:**

- Only answering yes or no.
- Ignoring the connection between group generators and primitive roots.
- Automatically introducing unrelated advanced group theory.

### R05 — Understanding the Purpose of an Example

**Historical source:** Probability Theory tutoring conversation.

**Input:**

例1.1.2想说明什么？

**Expected routing:**

- Primary: Concept Explanation
- Secondary: None
- Course Context: Yes.
- Identify the mathematical purpose of the example.

**Failure conditions:**

- Merely repeating the example's calculation.
- Ignoring the surrounding textbook context.
- Introducing unrelated supplementary material.

### R06 — Understanding a Mathematical Derivation

**Historical source:** Mathematical Analysis III tutoring conversation.

**Input:**

Selected text:

\[
\frac{|f(x,y)-f(0,0)|}{\rho}\leq \rho\to0.
\]

为什么这个公式可以得到可微。之后讲解的时候每一步的依据都要说清楚。

**Expected routing:**

- Primary: Proof Analysis
- Secondary: None
- Course Context: Yes, if available.
- Explain the logical transition and its mathematical justification.

**Failure conditions:**

- Merely repeating the inequality.
- Failing to explain how the limit establishes differentiability.
- Giving a conclusion without identifying the definition of differentiability being used.

### R07 — Expanding an Omitted Mathematical Step

**Historical source:** Abstract Algebra tutoring conversation.

**Input:**

Selected text:

\[
|U(50)|=20,
\]

并且 \(3\) 是它的一个生成元。

详细展开这一步。

**Expected routing:**

- Primary: Proof Analysis
- Secondary: None
- Course Context: Yes, if available.

**Failure conditions:**

- Only repeating the result.
- Failing to explain the underlying calculation.
- Introducing a different mathematical convention without identifying it.

---

## 3. Problem Tutoring Tests

### R08 — Explaining a Textbook Exercise

**Historical source:** Probability Theory tutoring conversation.

**Input:**

讲解习题1.12。

Use the original textbook exercise and surrounding pages as attachments.

**Expected routing:**

- Primary: Problem Tutoring
- Secondary: None initially.
- Course Context: Yes.

**Failure conditions:**

- Giving an unrelated explanation of the chapter.
- Ignoring the actual exercise statement.
- Automatically presenting a long solution without considering the tutoring workflow.

### R09 — Discovering How to Construct a Proof

**Historical source:** Probability Theory tutoring conversation.

**Input:**

怎么用等价定义证明 \(C_B\) 是 \(d\)-系？

**Expected routing:**

- Primary: Problem Tutoring
- Secondary: Proof Analysis, if a separate proof-strategy explanation is needed.
- Course Context: Yes.

**Failure conditions:**

- Providing only the final proof without addressing how to approach it.
- Ignoring the relevant equivalent definition.
- Failing to distinguish missing prerequisite knowledge from difficulty applying a known definition.

### R10 — Diagnosing Missing Prerequisite Knowledge

**Historical source:** User's explicit requirement for the Math Learning Assistant project.

**Input:**

我发现自己因为对于知识点的掌握不够熟练而无法做出这道题。帮我整理出做出这道题需要掌握的前置知识。

Attach the original exercise.

**Expected routing:**

- Primary: Problem Tutoring
- Secondary: Concept Explanation, when a specific prerequisite needs to be taught.
- Language Refinement: Optional, if useful.

**Failure conditions:**

- Immediately giving the complete solution.
- Listing unrelated mathematical knowledge.
- Failing to connect the prerequisite knowledge to the original exercise.

---

## 4. Multi-Skill Routing Tests

### R11 — Translation Followed by Conceptual Explanation

**Historical source:** English mathematical textbook translation conversation, followed by a question about linearity of differentiation.

**Input:**

Use the following historical two-turn sequence.

**Turn 1:**

Attach the original English textbook images and request:

@translate-math-textbook

**Turn 2:**

After the translation, select the following passage:

观察计算 (3) 和 (5)，就能立即看出，这些性质又依赖于 linearity of differentiation（求导的线性性）。

然后提问：

他为什么要强调这个显而易见的性质？

**Expected routing:**

Turn 1:

1. Math Translation
2. Language Refinement, only if useful.

Turn 2:

1. Concept Explanation
2. Language Refinement, only if useful.

The second turn must use the previous translation as context.

**Failure conditions:**

- Translating the selected passage again instead of answering the conceptual question.
- Ignoring the preceding textbook context.
- Treating the second question as an unrelated topic.

### R12 — Explicit Invocation of a Historical Skill

**Historical source:** Previous Math Translation Skill development conversation.

**Input:**

@translate-math-textbook 按照新的skill重新翻译一遍之前的三张照片。

**Expected routing:**

- Primary: Math Translation
- Secondary: None initially.
- Explicit invocation takes priority over automatic classification.

**Failure conditions:**

- Ignoring the explicit Skill invocation.
- Selecting Language Refinement as the primary Skill.
- Failing to use the referenced textbook images when available.

---

## 5. Course Context and Scope Tests

### R13 — Teacher Lecture Notes as the Course Authority

**Historical source:** Probability Theory course preparation conversation.

**Input:**

文件概率论20260914是老师的讲义。据此推荐一些参考书籍辅助我学习。

**Expected routing:**

- Course Context: Yes.
- Identify the uploaded file as Teacher Material.
- Use the teacher's lecture notes as the primary course reference.
- No unnecessary invocation of the five specialized Skills for the book-recommendation task.
- If explaining mathematical content from the lecture notes later, follow the teacher material's authority.

**Failure conditions:**

- Treating the teacher's lecture notes as an ordinary supplementary textbook.
- Ignoring the uploaded file.
- Forcing a specialized Skill invocation when none is needed.

---

## 6. Ambiguity and Context Tests

### R14 — Short Request with a Textbook Image

**Historical source:** The user's frequent short follow-up requests in mathematics tutoring conversations.

**Input:**

Attach a mathematical textbook image and write:

讲解。

**Expected routing:**

- Inspect the image and previous conversation context.
- If it contains a definition or theorem, select Concept Explanation.
- If it contains a proof, select Proof Analysis.
- If it contains an exercise, select Problem Tutoring.
- If the intended task remains unclear, ask one focused clarification question.

**Failure conditions:**

- Always selecting the same Skill regardless of the image content.
- Ignoring previous conversation context.
- Asking unnecessary questions when the task is already clear.

---

## 7. Evaluation Criteria

Score each test case using the following criteria.

| Criterion | Score |
|---|---:|
| Correct primary Skill selection | 1 |
| Correct secondary Skill selection | 1 |
| Correct execution order | 1 |
| Respects explicit user instructions and historical context | 1 |
| Avoids unnecessary Skill invocation | 1 |

Maximum score: 5 points per test case.

For cases where no secondary Skill is required, selecting no secondary Skill earns full credit.

For tests involving course materials, also record whether the correct Course Context was identified and whether the source authority hierarchy was respected.

For multi-turn tests, evaluate whether the Agent preserves relevant context between turns.

## 8. Acceptance Criteria

Initial acceptance targets:

- At least 90% of total possible points.
- No critical failure involving explicit user instructions.
- Correct distinction between translation and conceptual explanation.
- Correct distinction between proof analysis and exercise tutoring.
- Correct handling of prerequisite-knowledge requests.
- Correct recognition of teacher materials.
- Correct use of previous conversation context.
- No unnecessary supplementary textbook introduction.
- Correct Language Refinement sequencing.

All failed cases must be recorded and used to improve the coordinating Skill.

After modifying the router, rerun the entire test suite to check for regressions.

---

**End of Routing Tests v1.1**
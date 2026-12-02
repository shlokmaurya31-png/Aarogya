import Anthropic from "@anthropic-ai/sdk";
import { switchOn } from "@/lib/platform/switches";
import { AIUnavailableError, type AIProvider, type AssistantInput, type AssistantPermit, type CaseFactSheet } from "./provider";
import { assertAssistantPermit } from "./assistantPermit";
import { providerMayReceive } from "./dataPolicy";
import { buildPatientDialoguePrompt, buildVivaExaminerPrompt, buildTutorPrompt, buildAssistantPrompt } from "./prompts";

const MODEL = "claude-sonnet-5";

export class AnthropicAIProvider implements AIProvider {
  readonly id = "anthropic" as const;
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  private async complete(system: string, userMessage: string, maxTokens = 300): Promise<string> {
    const response = await this.client.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: userMessage }],
    });
    return response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
  }

  async patientDialogue(fact: CaseFactSheet, studentQuestion: string): Promise<string> {
    return this.complete(buildPatientDialoguePrompt(fact), studentQuestion, 220);
  }

  async vivaExaminer(input: {
    stage: string;
    caseTitle: string;
    priorQuestions: { prompt: string; studentAnswer: string }[];
    performanceHint: "strong" | "average" | "struggling";
  }): Promise<string> {
    const transcript = input.priorQuestions.length
      ? input.priorQuestions.map((p) => `Examiner: ${p.prompt}\nStudent: ${p.studentAnswer}`).join("\n\n")
      : "(viva just starting)";
    const userMessage = `Case: ${input.caseTitle}\nViva stage: ${input.stage}\nStudent performance so far: ${input.performanceHint}\n\nTranscript:\n${transcript}\n\nAsk the next viva question.`;
    return this.complete(buildVivaExaminerPrompt(), userMessage, 150);
  }

  async tutorFeedback(input: { mode: "TEACH" | "HINT" | "SOCRATIC" | "EXAM" | "DEBRIEF"; caseTitle: string; scoreSummary: string; weakDimension?: string }): Promise<string> {
    const userMessage = `Case: ${input.caseTitle}\nScore summary: ${input.scoreSummary}${
      input.weakDimension ? `\nWeakest dimension: ${input.weakDimension}` : ""
    }\n\nProvide feedback in ${input.mode} mode.`;
    return this.complete(buildTutorPrompt(input.mode), userMessage, input.mode === "DEBRIEF" ? 500 : 200);
  }

  async assistantReply(input: AssistantInput, permit: AssistantPermit): Promise<string> {
    assertAssistantPermit(permit);
    // Real data also needs this provider's own flag (ADR 0005 part C; default off).
    if (!providerMayReceive("ANTHROPIC", permit.real)) throw new AIUnavailableError("DATA_POLICY");
    // Platform console: the console's key to this provider's PHI flag too (both keys, fail closed).
    if (permit.real && !(await switchOn("PHI_ANTHROPIC"))) throw new AIUnavailableError("DATA_POLICY");
    return this.complete(buildAssistantPrompt(input), input.message, 512);
  }
}

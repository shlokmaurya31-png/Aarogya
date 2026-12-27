/** The failing steps in a gate's output (its "FAIL — …" lines), for the run's log; else its last error line, so a crash is named too. */
export function failingSteps(output: string, max = 20): string[] {
  const lines = output.split(/\r?\n/).map((l) => l.trim());
  const steps = lines.filter((l) => /^(?:FAIL|✗|✘)(?:\s|:|$)/.test(l));
  if (steps.length > max) return [...steps.slice(0, max), `… and ${steps.length - max} more`];
  if (steps.length) return steps;
  const error = lines.filter((l) => /(?:^|\s)\w*Error\b.*:/.test(l)).pop() ?? lines.filter((l) => l && !/^Command exited with non-zero status/.test(l)).pop();
  return error ? [`no step reported FAIL; last: ${error}`] : [];
}

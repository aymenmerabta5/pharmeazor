# Agent scripts (W6)

End-to-end agent scripts and their verbatim transcripts. The scripts themselves are Eve evals
in `apps/harness/evals/agent-scripts/`; this directory holds the recorded output.

- `transcripts/` - one Markdown file per script, written by the eval from the recorded turn
  (tool calls in order, with arguments and results, and the final reply). Each header states the
  date, the mode and which components were real or stubbed. Re-running a script overwrites its
  transcript.
- `transcripts-live/` - the recorded live runs of the same three scripts, kept separately from
  the stubbed transcripts.

How to run, what each script proves, and the honest scope of the recorded runs: see
`docs/agent-scripts.md`.

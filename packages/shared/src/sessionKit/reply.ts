// Verbatim copy of ~/repos/dotfiles/.claude/mods/session-kit/hooks/reply.ts at dotfiles main cd92c324 (blob fba4aeb771ad69507cb6052c99b8b83e5f49fe52).
// Fork-only: refresh with ./recopy.sh (FORK.md); drift.test.ts holds the body to the source and the blob.
// Fork logic built on it lives in ./decisions.ts, never in this file.
// ---- verbatim copy below ----
// The board's capture rules, kept free of `$` so the tests run them alone.

// A decision line as the user's global rule writes one: `Q1`, `- **Q2 …`, at a line's start. A numbered
// list marker (`1. Q1`) is a model's drift from the rule, read the same.
// The label must end at a separator, so "Q2's wording" is prose.
export const Q_LINE = /^\s*(?:[-*]\s+|\d+\.\s+)?(?:\*\*)?(Q\d+)(?=\**[\s:,.)—–-]|$)/
const LIST_MARKER = /^\s*(?:[-*]|\d+\.)\s+/
// A line that leads with its key words in bold and then the label (`- **Multi-line /board, Q65:**`): drift from the
// rule that replies show, so it starts a question line too, one only the finder model reads.
const LEAD_IN = /^\s*(?:[-*]\s+|\d+\.\s+)?\*\*[^*\n]{1,60}?,\s*(Q\d+)\**:/
// The rule's other end-of-reply block, which may follow the decisions: a heading, or its first line.
export const DECIDED_HEADING = /^\s*(?:#+\s*)?\**Decided without asking\b/i
// A heading: a markdown one, or a short line ending in a colon ("Still open:", "**Board and tools:**"). A wrapped
// question line never continues past one.
const HEADING = /^\s*(?:#+\s|\**[^:*\n]{1,40}\**:\**\s*$)/
// A status line that names labels rather than asking one: "Q6, Q7 and Q8 are still open.", "Q4 (the 19 rows), Q6
// (x) and Q8 (y) are still open.", a range ("Q35 to Q37", "Q35–Q37", "Q35 through Q37"), or one label that "is still
// open", its first label's own parenthesis allowed. Read only on a line that has no question's shape, so "Q9, Q10
// names: … My pick is …" still asks Q9.
const LISTS_LABELS = /^Q\d+\**(?:\s*\([^)]*\))?(?:(?:[\s,]+(?:and|to|through)?|\s*[-–—])\s*Q\d+\b|\s+(?:is|are)\s+(?:still\s+)?open\b)/i

export type Asked = { label: string; text: string }

// A question line as the user's rule shapes it: `Q<n>, <key words>: <question> My pick is <pick>: <reason>`. The
// key words hold no colon, so the question starts after the first `: `. The pick runs to the next `: `; with none,
// to the first sentence's end (a period, a space and a capital: "My pick is yes. CI passed." gives the reason "CI
// passed."), else to the line's end less one closing period, so "My pick is 1.7." keeps its decimal point. A pick
// that ends in a colon ("My pick is yes:", the reason on the next line), or "my pick is" with nothing after it, is
// not yet whole: no shape, so a wrapped line goes on joining. "My pick is" in any case: replies write "my pick is"
// inside a bold lead-in as often as at a sentence's start. The question may be empty ("**Q1, merge:** my pick is
// yes."), as the key words then say what is asked. A fact the person alone has ends at its question mark with no
// pick, as the rule allows: `pick` is absent then, so nothing offers to accept a pick that was never given.
// Undefined for any other line. Ceilings: a pick that holds a colon (`--from Q1: …` in backticks) ends at it, and
// one that holds ". " before a capital ("e.g. A") ends there.
export type Shape = { label: string; keys: string; question: string; pick?: string; reason?: string }
const SHAPE_HEAD = /^(Q\d+),\s*([^:]+?)\s*:\s+(.*)$/
const MY_PICK = /(?:^|\s)my pick is\s+/i
export const shapeOf = (line: string): Shape | undefined => {
  const head = SHAPE_HEAD.exec(line.replace(LIST_MARKER, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim())
  const [, label, keys, rest] = head ?? []
  if (label === undefined || keys === undefined || rest === undefined) return undefined
  const said = MY_PICK.exec(rest)
  if (said === null) return rest.endsWith('?') ? { label, keys, question: rest } : undefined
  const after = rest.slice(said.index + said[0].length)
  const colon = after.search(/:\s/)
  const stop = colon !== -1 ? colon : after.search(/\.\s+(?=[A-Z])/)
  const pick = (stop === -1 ? after.replace(/\.$/, '') : after.slice(0, stop)).trim()
  if (pick === '' || pick.endsWith(':')) return undefined
  const question = rest.slice(0, said.index).trim()
  const reason = stop === -1 ? '' : after.slice(stop + 1).trim()
  return reason === '' ? { label, keys, question, pick } : { label, keys, question, pick, reason }
}

// The label a line starts with, the rule's way or a bold lead-in's.
const labelLed = (line: string): string | undefined => Q_LINE.exec(line)?.[1] ?? LEAD_IN.exec(line)?.[1]

// Fenced code blanked to empty lines, so a question quoted in a code block, or a fence the reply never closed, asks
// nothing and a line index still names the same line.
const FENCE = /^\s{0,3}(`{3,}|~{3,})(.*)$/
const unfenced = (lines: readonly string[]): string[] => {
  let open: string | undefined
  return lines.map(line => {
    const fence = FENCE.exec(line)
    const [, mark = '', rest = ''] = fence ?? []
    if (open === undefined) {
      if (fence !== null) open = mark
      return fence === null ? line : ''
    }
    if (fence !== null && mark[0] === open[0] && mark.length >= open.length && rest.trim() === '') open = undefined
    return ''
  })
}

// A "Decided without asking" section blanked: its heading and the bullets under it, which are choices made, not
// questions, a bullet that starts with a label included ("- Q2: kept the old key words"). A line that starts with
// a label ends it when it reads as a question, wrapped lines joined (readAt), or when a blank line comes before it,
// since the rule puts the section before the block and the block's first line may be one only the finder reads. Any
// other line that is no bullet, indented continuation or blank line ends it too.
const undecided = (lines: readonly string[]): string[] => {
  const out = [...lines]
  let inside = false
  let blank = false
  lines.forEach((line, at) => {
    if (DECIDED_HEADING.test(line)) {
      inside = true
      blank = false
      out[at] = ''
    } else if (inside && line.trim() === '') {
      blank = true
    } else if (inside && labelLed(line) !== undefined && (blank || readAt(lines, at) !== undefined)) {
      inside = false
    } else if (inside && (/^\s+\S/.test(line) || LIST_MARKER.test(line))) {
      out[at] = ''
    } else {
      inside = false
    }
  })
  return out
}

// A line that wraps joins at most this many lines after it: the rule asks one line per question, so a longer wrap
// is more likely prose that follows the line than the line itself.
const JOIN_MAX = 3

// The question that starts on line `at`, read whole: the line in the rule's shape, or joined with the next lines,
// up to JOIN_MAX of them, until the join first has a shape; a blank line, another question line, a heading or a
// fence ends the join. A join that ends at its question mark with no pick goes on only to a next line that starts
// with "My pick is" (the pick wrapped onto a line of its own); prose after it that says "my pick is" mid-sentence
// stays out, and the question stays a fact question. A pick cut at its colon ("My pick is yes:") joins on to its
// reason. Indented lines under the question continue it, as a list item's lines do. `next` is the first line past it.
// Ceiling: a question that runs on in a second question before its pick ("Merge now?\nOr wait until Monday? My pick
// is now: CI.") is read as a fact question, its pick lost.
type Read = { asked: Asked & { keys: string }; next: number }
const PICK_LINE = /^\s*(?:[-*]\s+|\d+\.\s+)?(?:\*\*)?my pick is\b/i
const readAt = (lines: readonly string[], at: number): Read | undefined => {
  const taken: string[] = []
  for (let i = at; i <= at + JOIN_MAX && i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (i > at && (line.trim() === '' || labelLed(line) !== undefined || HEADING.test(line))) break
    // the first line's list marker, and a pick line's, are no part of the question's text
    taken.push(i === at || PICK_LINE.test(line) ? line.replace(LIST_MARKER, '') : line)
  }
  const joined = taken.findIndex((_, n) => {
    const shape = shapeOf(taken.slice(0, n + 1).join(' '))
    return shape !== undefined && (shape.pick !== undefined || !PICK_LINE.test(taken[n + 1] ?? ''))
  })
  if (joined === -1) return undefined
  let next = at + joined + 1
  while (next < lines.length && /^\s+\S/.test(lines[next] ?? '') && labelLed(lines[next] ?? '') === undefined) next++
  const text = [...taken.slice(0, joined + 1), ...lines.slice(at + joined + 1, next)].join(' ').replace(/\s+/g, ' ').trim()
  const shape = shapeOf(text)
  return shape === undefined ? undefined : { asked: { label: shape.label, keys: shape.keys, text }, next }
}

// A reply's question lines, each with the line it starts on: the asked ones, and the unread ones, each label once
// and none the reply asks in its shape elsewhere ("Still open:\n- Q79: the merge" under a shaped Q79), with the
// line's own text.
type At = { at: number }
type Scan = { asked: Array<Asked & { keys: string } & At>; unread: Array<Asked & At> }
const scan = (reply: string): Scan => {
  const lines = undecided(unfenced(reply.split('\n')))
  const asked: Scan['asked'] = []
  const unread: Scan['unread'] = []
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? ''
    const label = labelLed(line)
    if (label === undefined) continue
    const read = readAt(lines, at)
    if (read !== undefined) {
      asked.push({ ...read.asked, at })
      at = read.next - 1
    } else if (!LISTS_LABELS.test(line.replace(LIST_MARKER, '').replace(/\*\*/g, '').trim())) {
      unread.push({ label, text: line.replace(LIST_MARKER, '').trim(), at })
    }
  }
  const once = unread.filter((q, n) => unread.findIndex(u => u.label === q.label) === n && !asked.some(a => a.label === q.label))
  return { asked, unread: once }
}

// The questions a reply asks, read by pattern anywhere in it: every line that starts with a label and has the
// question's shape (shapeOf), whatever stands around it, since prose after the block hid it and prose between two
// questions hid the first. `unread` names the labels of the lines that start with one and are in no shape: they are
// for the finder model, and a warning when it cannot read them either. A status line that lists labels is neither
// (it asks nothing). Fenced code and a "Decided without asking" section are left out first. Ceilings: an
// explanation list that starts each line with a label (`- Q1: the rule you agreed to.`) is unread, and costs the
// finder a call; a label line the patterns do not lead with (`### Q4, …`, `1) Q4, …`, a lowercase `q4, …`) is
// neither asked nor unread.
export const askedQuestions = (reply: string): { asked: Array<Asked & { keys: string }>; unread: string[] } => {
  const { asked, unread } = scan(reply)
  return { asked: asked.map(({ label, keys, text }) => ({ label, keys, text })), unread: unread.map(q => q.label) }
}

// What the finder model reads: each unread line and the EXCERPT_AFTER lines below it, up to the next unread line, in
// the reply's order, rather than the reply's tail, where an unread line early in a long reply never showed and was
// then warned of as unreadable. One excerpt per label, never two merged, so the cut judge.ts findPrompt makes to each
// cannot take a later label's line with it; findPrompt joins the excerpts, marking each gap, and says how many fit.
// Empty when nothing is unread.
const EXCERPT_AFTER = 3
export type Excerpt = { label: string; text: string }
export const unreadExcerpts = (reply: string): Excerpt[] => {
  const lines = reply.split('\n')
  const unread = scan(reply).unread
  return unread.map((q, n) => ({ label: q.label, text: lines.slice(q.at, Math.min(q.at + EXCERPT_AFTER + 1, unread[n + 1]?.at ?? lines.length)).join('\n') }))
}

// The questions a reply asks by pattern alone, under the name the T3 Code fork imports: the asked lines and, as
// asked, each unread line with its own text, in the reply's order, as the walk it replaces read them. Until the
// fork has a finder of its own, an unread line still asks there; session-kit reads askedQuestions instead.
export const trailingQuestions = (answer: string): Asked[] => {
  const { asked, unread } = scan(answer)
  return [...asked, ...unread].sort((a, b) => a.at - b.at).map(({ label, text }) => ({ label, text }))
}

// What the person's reply does to the open questions. Only a label in an explicit form answers it: `Q4:`, `Q4 - x`,
// `Q4 yes`, `yes to Q4`, `ok, Q4`, `your picks for Q4`, `Q4 is not a decision`. An assent counts where it starts the
// label's clause (the sentence's start, or right after a comma) or ends it, so "Q4 no longer matters", "agreed Q4
// is confusing" and "Did I say yes to Q4?" are prose. A sentence that ends in a question mark, doubts (not sure, no
// idea) or asks for alternatives makes no form in it explicit ("Q4: what do you mean?", "Q4: no, give me
// alternatives"), and so does a label's answer that opens by asking to be told more ("Q2: Explain further"); around an assent, a refusal (don't, can't, won't, wrong, no longer) does too ("No, Q4 is wrong"),
// where after a colon it is the answer ("Q4: don't merge"). A label in passing ("Why Q4?", "Q4 is next", "Q4's
// wording") answers nothing, and the judge reads it (looseLabels). An explicit label answers that question, or drops
// it when its own stretch of text says "not a decision" ("Q1 and Q2: not a decision" answers Q1 and drops Q2: a
// stretch runs to the next label, and a range's labels share one). "Go with your picks" answers every question of
// the newest asking reply that no label settled and the message does not name in passing (`passing`: "go with your
// picks except Q2" leaves Q2 to the judge); with labels present only the plural does, so "Q2: go with your pick"
// stays Q2's, and "your picks for Q1 and Q2" answers those two alone. "Not a decision" with no label drops them all.
// Anything else leaves every question open, which is the point of the board. A clause that turns the picks down or
// asks about them ("don't go with your picks", "why go with the picks?") accepts nothing. Quoted (`> `) and fenced
// lines are left out: they are the reply's words pasted back, not the person's answer, except that a label opening
// its line over nothing but such lines was answered with them ("Q4:" over a code block), unless they doubt or ask. A
// label whose answer only says yes to another ("Q4: yes to Q5") answers that one and stays open itself. Ceilings: a typo ("G wit hall
// your picks") or "use your picks sparingly" is misread; a question later in the same sentence takes the form before
// it to the judge ("Q2 yes, and why Q1?"), as does a refusal word beside an assent that refuses something else
// ("yes to Q4, the old one was wrong"); an assent that answers something else ("ok, Q4.") closes Q4. The Questions tab's buttons put
// either right.
// Key words answer nothing here: the patterns read labels and the picks phrases, never key words. Key words answer
// only through the judge, which reads them in their meaning and holds a question from an earlier reply to every one
// of them appearing in the message (judge.ts scopeVerdict); a word match here would close a question on a passing
// mention.
export type Reply = { answer: string[]; drop: string[]; turn: 'answer' | 'drop' | null; passing?: string[] }

// In any case: the person types "yes to q68 and q69" more often than "Q68" (12 of the 19 labelled answers in
// this repo's transcript to 2026-10-20, 12 of the 21 messages naming a label), and the case-sensitive read left
// every one of them open. A range ("Q7 to Q10", "Q7-Q10", "Q7–Q10", "Q7—Q10", "Q7 through q10") names every label
// from one end to the other: "Yes to Q7 to q10" left Q8 and Q9 open (2026-10-20, session-board/DOT-204). Its second
// label keeps its Q, so a quarter-year ("Q3-2026", "Q4-23") is no range. Every range in this machine's transcripts
// before DOT-204 kept it: 5 of 5 in user rows, 104 of 104 in the assistant's text (the rows of every .jsonl under
// ~/.claude/projects stamped before 2026-10-20T19:16Z, scratchpad projects, meta rows and subagents' prompts left
// out, a command's arguments read; matched by /\bQ\d+\s*(-|–|—|to|through|thru)\s*Q?\d+\b/i, a passage seen in several
// rows counted once). A reversed range, or one of more than RANGE_MAX labels ("Q1 to Q999"), names only its
// ends. Ceilings: a range of quarters ("Q1–Q4 2026") names Q2 and Q3 as well, as a quarter's "q2" names Q2; "from Q2
// to Q5" in passing names Q3 and Q4 too; a range broken across lines ("Q7 -" ending one, "Q10" starting the next) is
// still one; a path or URL ("lib/Q7-Q10.sh") names the whole range, as `lib/q1.sh` names Q1.
const LABEL = /\bQ(\d+)(?:\s*(?:[-–—]|\bto\b|\bthrough\b)\s*Q(\d+))?\b/gi
const RANGE_MAX = 20
export type Mention = { labels: string[]; index: number }

const labelsOf = (m: RegExpExecArray): string[] => {
  const [from, to] = [Number(m[1]), Number(m[2] ?? m[1])]
  const span = to - from + 1
  return span >= 1 && span <= RANGE_MAX ? Array.from({ length: span }, (_, n) => `Q${from + n}`) : [`Q${from}`, `Q${to}`]
}

// Each label or range a text names, in order, with where it starts: judge.ts scopeVerdict's reading of the message
// and of the last reply.
export const labelMentions = (text: string): Mention[] => [...text.matchAll(LABEL)].map(m => ({ labels: labelsOf(m), index: m.index }))

// The explicit forms around a label. Leading it, from the start of its clause: an assent ("yes to Q4", "ok, Q4"),
// or a pick given for it ("go with your picks for q15 and q16", the person's own words); either needs the label, or
// the list it starts, to end the clause. After it: a colon; a dash with a space on either side ("Q4 - merge it",
// where "Q3-2026" is a quarter, and "Q7 - Q10" a range LABEL has already read whole); an assent that ends the
// clause ("Q1 yes", "Q1 no, actually"); or "not a decision".
const ASSENT = String.raw`(?:yes|no|ok|okay|sure|fine|agreed|alright)`
const ASSENT_LEAD = new RegExp(String.raw`(?:^|,)[\s*]*(?:${ASSENT}\W+)*${ASSENT}\b[\s,:]*(?:to\s+)?\**$`, 'i')
const PICK_FOR = /\bpicks?\s+for\s+\**$/i
const SAID_AFTER = /^\**(?:\s*:|[ \t]+[-–—][ \t]+(?=\S)|[\s,:]*(?:(?:is|was|are|were)\s+)?(?:also\s+)?not\s+a\s+decision\b)/i
const CLAUSE_END = /^\**[ \t]*(?:[.!;,)\n]|$)/
// A dash that ends its line ("Q4 -"), read like a colon only under a label that opens its line, so "Still waiting on
// Q4 -" over a next line answers nothing.
const DASH_ENDS = /^\**[ \t]+[-–—][ \t]*(?=\n)/
// What a label's body may hold and still be no words of its own, when the next label follows it.
const LEADS_NEXT = /^[\s\p{P}\p{S}]*(?:(?:and|also|plus|then|or)\b[\s\p{P}\p{S}]*)?$/iu
// A paste that asks or doubts, read as words on a label's line are, a question mark anywhere in it included.
const asks = (paste: string): boolean => /\?[)\]"'’”*_]*(?=\s|$)/.test(paste) || DOUBT.test(paste) || ASKS_MORE.test(paste)
// A label's own colon or dash, on its line or ending it, then only an assent and "to", or a pick given for, before the
// next label: "Q4: yes to Q5", "Q4: ok, yes to Q5", "Q4: (yes to Q5)", "Q4: go with your pick for Q5". Assents joined by
// a comma only, so "Q4: yes. Yes to Q5" answers both. Ceiling: a word ASSENT lacks ("Q4: yep to Q5") answers Q4.
const POINTER = new RegExp(String.raw`^\**[ \t]*(?::|[ \t]+[-–—])[*_: \t(]*(?:\n\s*(?:(?:[-*+]|\d+[.)])[ \t]+)?)?[\s*]*`
  + String.raw`(?:${ASSENT}[ \t,]+)*(?:${ASSENT}\s+to|go\s+with\s+(?:your|the)\s+picks?\s+for)\s+\**$`, 'i')
// An assent ends its clause at punctuation, the line's end, a courtesy ("Q4 yes please") or the next label, so "Q1 yes
// Q2 no Q3 ok" answers all three.
const ASSENT_AFTER = new RegExp(String.raw`^\**[ \t]+${ASSENT}\**(?:[ \t]+(?:please|thanks|thank you))?[ \t]*(?:[.!;,)\n]|$|(?=\**Q\d))`, 'i')
// No form answers in a sentence that asks (it ends in `?`, closing punctuation after it allowed: "Q4: use 1.7?",
// "Q4: (merge now?)"), or in a label's answer (its text to the next label or the line's end) that doubts or asks
// for alternatives: "Q4: not sure yet", "Q4: no, give me alternatives", "Q4: no. Come back with other options" (a
// refusal that asks for alternatives answers nothing, as the judge's prompt was measured to read it). The words
// alone are no such ask ("Q4: use the alternatives table", "Q4: no, use option B"). Nor does an answer that opens
// by asking to be told more, as whole words in any case right after the label's own form, a courtesy, filler or "can
// you" before them allowed: "Q2: Explain further", "Q4: please elaborate", "Q4: can you explain further", "Q4: why
// not both", "Q4: I don't understand", "Q4: ok, explain". Only the opening counts, so "Q4: use B and explain why in
// the PR" answers. Ceiling: such words opening a real answer leave the question to the judge too: a verb ("Q4:
// expand it to both Macs", "Q4: explain the second option, then go with it", "Q4: clarify in the docs"), an
// idiomatic yes ("Q4: why not, merge it"), a heading ("Q4: more details below: go with B", "Q4: unclear wording, use
// B", "Q4: not clear-cut, go with B"), "need more" or "go into more" as a request in the answer ("Q4: need more tests
// before merge"), or an assent before or after the label ("yes to Q4, explain why in the PR", "Q4 ok, explain it in
// the PR"); and an ask in other words ("Q4: how would that work", "Q4: but why", no question mark) is read as an
// answer.
const ASKS = /\?[)\]"'’”*_]*\s*$/
const ALTERNATIVES = String.raw`\b(?:give me|come back with|(?:can you )?suggest|any)\s+(?:some\s+|more\s+)?(?:other\s+)?(?:alternatives?|options?)\b`
const DOUBT = new RegExp(String.raw`\b(?:not sure|unsure|no idea)\b|${ALTERNATIVES}`, 'i')
const ASKS_MORE = new RegExp(String.raw`^[\s*_:,\-–—"'‘“\x60(\[~]*`
  + String.raw`(?:(?:please|pls|hmm|ok|okay|wait|sorry|(?:can|could|would) you)[\s,]+)*`
  + String.raw`(?:explain|elaborate|clarify|expand|tell me (?:more|about|why|how)|say more|walk me through|go deeper|give me more`
  + String.raw`|go into more|help me understand|(?:i )?need more|more (?:detail|details|context|info|information)|what do you mean`
  + String.raw`|what does (?:that|this|it) mean|what(?:['’]?s| is) the difference|why|how come|unclear|not clear|(?:i['’]?m |i am )?confused`
  + String.raw`|(?:i )?(?:do not|don['’]?t) (?:understand|follow|get it))(?![a-z0-9])`, 'i')
// An assent or a pick given also takes a refusal in its sentence as no answer ("No, Q4 is wrong", "Don't say yes to
// Q4"); after a colon or a dash the same words are the answer itself ("Q4: don't merge", "Q4: no, that's wrong").
const REFUSAL_WORD = /\b(?:don['’]?t|do not|can['’]?t|cannot|won['’]?t|wrong|no longer)\b/i
// A sentence ends at `.`, `!` or `?` (closing punctuation after it included) before a space or the text's end, so
// never inside a token (`1.7`, `v1.7`, `example.com`), and at `;` or a line break; a period that closes a common
// abbreviation (e.g., i.e., etc., vs., Mr., Mrs., Dr.) ends none. Each end is the index of its last character.
const BOUND = /[.!?][)\]"'’”*_]*(?=\s|$)|[;\n]/g
const ABBREVIATION = /\b(?:e\.g|i\.e|etc|vs|mr|mrs|dr)\.$/i
const bounds = (text: string): number[] =>
  [...text.matchAll(BOUND)].map(m => m.index + m[0].length - 1).filter(at => text[at] !== '.' || !ABBREVIATION.test(text.slice(Math.max(0, at - 6), at + 1)))
// Labels listed on one line ("q68 and q69", "Q3, Q4", "Q1 & Q2") share the form of the list: one leading the
// first, when the list ends its clause, or one after the last.
const LISTED = /^(?:[ \t,&*]|\band\b)+$/i

// The person's phrasing, within one clause: "go with / go for … picks", "take / use / follow your picks", or
// a clause that is only "(yes|ok|…) (to) (all) your picks": "Yes to all your picks" is their commonest answer.
// Picks given for labels ("go with your picks for Q1 and Q2") are those labels' answer, not the whole reply's.
const picksSaid = (plural: string): RegExp => new RegExp(String.raw`\bgo(?:ing)?\s+(?:with|for)\b[^.\n]*\b(?:your|the|all)\s+pick${plural}\b(?!\s+for\s+\**Q\d)`
  + String.raw`|\b(?:take|use|follow)\s+(?:all\s+)?(?:your|the)\s+pick${plural}\b(?!\s+for\s+\**Q\d)`
  + String.raw`|^\W*(?:(?:yes|ok|okay|sure|fine|agreed|alright)\W+)?(?:to\s+)?(?:all\s+)?your\s+pick${plural}\W*$`, 'i')
const PICKS_ANY = picksSaid('s?')
const PICKS_PLURAL = picksSaid('s')
const REFUSAL = /\b(?:don'?t|do not|not|never|won'?t|wrong|disagree|reject\w*|instead)\b|\?\s*$/i
const NOT_A_DECISION = /\bnot a decision\b/i

// A prompt's clauses: sentences (each keeps its mark, so a question shows), then commas and "but".
const clauses = (prompt: string): string[] => prompt.split(/(?<=[.!?;\n])|,|\bbut\b/i)

// The person's own words: quoted (`> `) and fenced lines blanked, so a pasted question line is not their answer.
// `pasted` holds each blanked line's text by its index, the quote marks taken off, where any is left: a fence's own
// line and a bare `>` hold none. A label opening its line, its colon ending it, over such lines and no words was
// answered with a code block or a quote ("Q4:" over a fenced `select 1`); readMentions reads them for doubt.
type Own = { text: string; pasted: ReadonlyMap<number, string> }
const ownWords = (prompt: string): Own => {
  const raw = prompt.split('\n')
  const fenced = unfenced(raw)
  const lines = fenced.map(line => (/^\s*>/.test(line) ? '' : line))
  const pasted = new Map(raw.flatMap((line, n): Array<[number, string]> => {
    const inFence = fenced[n] === '' && line !== ''
    const said = inFence ? line : /^\s*>/.test(line) ? line.replace(/^\s*(?:>\s?)+/, '') : ''
    // A fence's own line holds no text, inside a quote too ("> ```").
    return said.trim() === '' || FENCE.test(said) ? [] : [[n, said]]
  }))
  return { text: lines.join('\n'), pasted }
}
const lineOf = (text: string, at: number): number => text.slice(0, at).split('\n').length - 1

// Each mention in the person's own words, and whether an explicit form names it.
type Heard = Mention & { explicit: boolean }
const readMentions = ({ text, pasted }: Own): Heard[] => {
  const ends = bounds(text)
  const found = [...text.matchAll(LABEL)]
  const spans = found.map((m, n) => {
    const start = m.index
    const end = start + m[0].length
    const from = (ends.filter(at => at < start).at(-1) ?? -1) + 1
    // A label whose own colon or dash ends its line ("Q4:", "Q4 - ") has its answer on the next line with words,
    // read as it would be on the label's line: its sentence runs from those words to their first bound, and the
    // answer from them to their line's end or the next label. A list marker opening that line ("1. ", "- ") is
    // skipped. An assent or a pick leading a label ("yes to Q4") never reads on: its answer is its own line.
    // Ceiling: only that first sentence and line count, so a doubt further down ("Q4:", "- merge it", "- not sure
    // about the second") is not seen.
    const below = /^[*_ \t]*(?::|[ \t]+[-–—])[*_: \t]*\n\s*(?:(?:[-*+]|\d+[.)])[ \t]+)?/.exec(text.slice(end))?.[0]
    const words = end + (below?.length ?? 0)
    const [prev, next] = [found[n - 1], found[n + 1]]
    // When the next words are the next label's ("Q3:" over a block, then "Q4: why?" or "**Q4:** why?"), the sentence
    // ends on this label's own line, which its colon ends.
    const nextHead = next === undefined ? undefined : next.index - (/\**$/.exec(text.slice(0, next.index))?.[0].length ?? 0)
    const to = below !== undefined && nextHead !== undefined && words >= nextHead
      ? text.indexOf('\n', end) - 1
      : ends.find(at => at >= words) ?? text.length
    const sentence = text.slice(from, to + 1)
    const lineEnd = text.indexOf('\n', words)
    const answerEnd = Math.min(found[n + 1]?.index ?? text.length, lineEnd === -1 ? text.length : lineEnd)
    const answer = text.slice(start, answerEnd)
    const before = text.slice(from, start)
    const ahead = text.slice(end)
    const body = text.slice(words, answerEnd)
    // A colon or a dash with nothing after it ("Q4:" alone, or "Q3:" with "Q4:" on the next line) answers nothing,
    // unless a code block or a quote sits between it and the next words, under a label that opens its line (a list
    // marker or emphasis before it at most: "Not sure about Q4:" over a quote answers nothing); a list of labels
    // opens it with its first ("Q3 and Q4:" over a quote). When the paste is the whole answer it is read for doubt
    // as words on the label's line are, a question mark anywhere in it included, so the question pasted back under
    // its own label asks and a code block with a `?` in it stays open; words under it are the answer instead, so
    // "Q4:" over a quoted "Merge now?", then "yes", answers Q4.
    const labelLine = lineOf(text, start)
    const pastedIn = (from: number, to: number): string[] => [...pasted].flatMap(([line, said]) => (line > from && line <= to ? [said] : []))
    let first = n
    for (let k = n; k > 0; k--) {
      const [a, b] = [found[k - 1], found[k]]
      if (a === undefined || b === undefined || !LISTED.test(text.slice(a.index + a[0].length, b.index))) break
      first = k - 1
    }
    const head = found[first]?.index ?? start
    const opensLine = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\**$/.test(text.slice(text.lastIndexOf('\n', head - 1) + 1, head))
    const paste = opensLine ? pastedIn(labelLine, lineOf(text, words)).join('\n') : ''
    // Punctuation or a connective alone before the next label ("and Q5: yes", "(Q5: yes)", "## Q5: yes") is none of
    // this label's own words.
    const hasWords = /[^\s*_:\-–—]/.test(body) && !(next !== undefined && answerEnd === next.index && LEADS_NEXT.test(body))
    const pasteAsks = !hasWords && asks(paste)
    const doubts = ASKS.test(sentence) || DOUBT.test(answer) || ASKS_MORE.test(body) || pasteAsks
    // A label whose answer only assents to the next label ("Q4: yes to Q5", "Q4:" over "yes to Q5") answers that
    // one, not itself: the words name Q5, and Q4 stays open. Not across a paste that is itself an answer: "Q4:" over
    // a block, then "yes to Q5", answers both; over a quoted "Merge now?" it answers Q5 alone.
    const reaches = (a: RegExpExecArray, b: RegExpExecArray): boolean => {
      const between = pastedIn(lineOf(text, a.index), lineOf(text, b.index)).join('\n')
      return POINTER.test(text.slice(a.index + a[0].length, b.index)) && (between === '' || asks(between))
    }
    const points = next !== undefined && reaches(m, next)
    const pointed = prev !== undefined && reaches(prev, m)
    return { labels: labelsOf(m), index: start, end, ahead,
      lead: ASSENT_LEAD.test(before) || PICK_FOR.test(before) || pointed,
      said: (SAID_AFTER.test(ahead) || (DASH_ENDS.test(ahead) && opensLine)) && (hasWords || paste !== '') && !points,
      assent: ASSENT_AFTER.test(ahead), doubts, refuses: doubts || REFUSAL_WORD.test(sentence) }
  })
  // runs of labels listed together
  const lists: number[][] = []
  spans.forEach((s, n) => {
    const prev = spans[n - 1]
    const list = lists.at(-1)
    if (prev !== undefined && list !== undefined && LISTED.test(text.slice(prev.end, s.index))) list.push(n)
    else lists.push([n])
  })
  const explicit = new Set<number>()
  for (const list of lists) {
    const first = spans[list[0] ?? -1]
    const last = spans[list.at(-1) ?? -1]
    if (first === undefined || last === undefined) continue
    for (const n of list) {
      const s = spans[n]
      if (s === undefined) continue
      // A listed label borrows the last one's form with its doubt: "Q3 and Q4: explain", "Q3 and Q4 yes, not sure"
      // and "yes to Q3 and Q4, not sure" answer neither.
      const said = (s.said && !s.doubts) || (last.said && !last.doubts)
      // A lead before a list ("yes to Q3, Q4, not sure") is the list's, so the first label's own lead, ended by the
      // comma after it, does not answer it apart from the rest.
      const led = first.lead && CLAUSE_END.test(last.ahead)
      const borrowed = (last.assent || led) && !last.doubts
      const assented = (borrowed || s.assent || (s.lead && !led && CLAUSE_END.test(s.ahead))) && !s.refuses
      if (said || assented) explicit.add(n)
    }
  }
  return spans.map((s, n) => ({ labels: s.labels, index: s.index, explicit: explicit.has(n) }))
}

export const readReply = (prompt: string): Reply => {
  const own = ownWords(prompt)
  const { text } = own
  const hits = readMentions(own)
  const answer: string[] = []
  const drop: string[] = []
  hits.forEach((m, n) => {
    if (!m.explicit) return
    const stretch = text.slice(m.index, hits[n + 1]?.index ?? text.length)
    const into = NOT_A_DECISION.test(stretch) ? drop : answer
    for (const label of m.labels) if (!answer.includes(label) && !drop.includes(label)) into.push(label)
  })
  const picks = hits.length === 0 ? PICKS_ANY : PICKS_PLURAL
  const accepted = clauses(text).some(c => picks.test(c) && !REFUSAL.test(c))
  const turn = accepted ? 'answer' : hits.length === 0 && NOT_A_DECISION.test(text) ? 'drop' : null
  // what the sweep leaves to the judge: labels in the person's own words only, as a quoted question is no mention
  const named = new Set(hits.flatMap(m => (m.explicit ? m.labels : [])))
  const passing = [...new Set(hits.flatMap(m => (m.explicit ? [] : m.labels)))].filter(label => !named.has(label))
  return passing.length === 0 ? { answer, drop, turn } : { answer, drop, turn, passing }
}

// The labels a message names in no explicit form, a quoted or fenced line's included: the judge decides these,
// and leaves them open when it cannot. A label also named explicitly is readReply's.
export const looseLabels = (prompt: string): string[] => {
  const explicit = new Set(readMentions(ownWords(prompt)).flatMap(m => (m.explicit ? m.labels : [])))
  return [...new Set(labelMentions(prompt).flatMap(m => m.labels))].filter(label => !explicit.has(label))
}

// An open question as the closing rule reads it; board.py's question row carries these and more. `at` is UTC ISO,
// which sorts as text.
export type OpenRow = { label: string; turn: string; at: string }

// The reply that asked last: the turn of the open question asked most recently. Not the last row: a question
// asked again is updated in place (board.py ask), so an old row can carry the newest turn. A tie keeps the later row.
export const lastTurn = (open: readonly OpenRow[]): string | undefined =>
  open.reduce<OpenRow | undefined>((best, q) => (best === undefined || q.at >= best.at ? q : best), undefined)?.turn

// The open rows a person's reply settles. A label names the newest open row carrying it (the last in file order);
// "your picks", or a bare "not a decision", settles the rest of the newest asking turn, a label the message names
// in passing left to the judge. Drops go first, so "go with your picks, but Q3 is not a decision" drops Q3 and
// answers the rest. `answered` and `dropped` hold the labelled
// rows then the swept ones; `swept` names the swept ones apart, which the CLI closes by turn (board-file.ts closes).
export type Settled<T extends OpenRow> = { answered: T[]; dropped: T[]; swept: T[] }
export const settles = <T extends OpenRow>(open: readonly T[], reply: Reply): Settled<T> => {
  const named = (labels: string[]) => labels.flatMap(label => open.filter(q => q.label === label).slice(-1))
  const drop = named(reply.drop)
  const answer = named(reply.answer)
  const settled = new Set([...drop, ...answer])
  const turn = lastTurn(open)
  const spared = new Set(reply.passing ?? [])
  const swept = reply.turn === null || turn === undefined ? [] : open.filter(q => q.turn === turn && !settled.has(q) && !spared.has(q.label))
  return {
    answered: [...answer, ...(reply.turn === 'answer' ? swept : [])],
    dropped: [...drop, ...(reply.turn === 'drop' ? swept : [])],
    swept,
  }
}

// The prompt the Questions tab's [ask] fills. Sending it brings a question back; it answers nothing.
export const ASK_PREFIX = 'Back to '
export const isAskBack = (prompt: string): boolean => prompt.startsWith(ASK_PREFIX)

// URLs in text, markdown's `[x](url)` included. Trailing punctuation and `**bold**` marks come off here
// so one link is not two; the CLI trims the same and drops noise. Ceiling: a URL with parentheses in it
// (a Wikipedia title) is cut at the first one, the price of reading `[x](url)`.
const URL = /https?:\/\/[^\s<>()[\]"'`]+/g
export const urlsIn = (text: string): string[] => [...new Set((text.match(URL) ?? []).map(u => u.replace(/[.,;:!?*]+$/, '')))]

// The Bash calls whose output links are worth keeping: GitHub's CLI and pushes.
export const isLinkCommand = (command: string): boolean => /(?:^|[\s;&|(])(?:gh\s|git\s+push\b)/.test(command)

// A Bash call that makes a pull request: `gh pr create`, at a command position (as isLinkCommand reads `gh`),
// with `-R owner/repo` or any flags after it. Its output names the PR it made by its URL, on a line of its own
// (every create in this machine's transcripts to 2026-10-28, 14 of them: alone, or followed by gh's `#17 OPEN · 1
// commit · 9 files` summary, or among a chain's other lines), which is how the board learns this session, or a
// subagent of it, created it (session-board/DOT-296). Ceilings: a PR made another way (the GitHub MCP, a push and
// the web page) is a link at most, never a created PR; a chain that also prints another PR's URL (`gh pr create
// … && gh pr view 5`) marks that one created too; the words unquoted in an echo (`echo gh pr create`) match as
// isLinkCommand's `gh` does, and mark a PR only where the output prints a PR url, which an echo of them does not.
export const isPrCreate = (command: string): boolean => /(?:^|[\s;&|(])gh\s+pr\s+create\b/.test(command)

// The pull-request URLs in text, each once: `gh pr create` prints the PR's; a push's `pull/new/<branch>` is no PR
// (the number is what board.py's link_kind reads too).
const PR_URL = /https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/\d+/g
export const prUrlsIn = (text: string): string[] => [...new Set(text.match(PR_URL) ?? [])]

// A Bash call that may change a pull request's state or branches: any `gh pr <verb>` but the ones that only read
// (view, list, status, diff, checks, checkout) and create, which the capture handles. After one, the PR facts the
// board keeps are read again at once rather than at the next poll (`gh pr merge` here would otherwise leave the
// PR on the tab for up to PR_STALE_MS).
export const isPrChange = (command: string): boolean =>
  /(?:^|[\s;&|(])gh\s+pr\s+(?!(?:create|view|list|status|diff|checks|checkout)\b)[a-z-]+/.test(command)

// A command with heredoc bodies, quoted text and `#` comments blanked, its length kept, so a position found in it is the
// same position in the command: a quote keeps its marks around underscores, the rest turns to spaces, newlines kept.
const blanked = (command: string): string => command
  .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, m => `<<${m.slice(2).replace(/[^\n]/g, ' ')}`)
  .replace(/"[^"]*"|'[^']*'/g, m => `${m.charAt(0)}${'_'.repeat(m.length - 2)}${m.charAt(0)}`)
  .replace(/(^|\s)#[^\n]*/g, (m, before: string) => `${before}${' '.repeat(m.length - before.length)}`)

// A Bash call that sends work out of the session, the adoption nudge's trigger (relay redesign v3, S8): a `git push`,
// a `gh pr create`, or a deploy, which is `deploy` run by a deploy CLI or a package manager's script runner (`pnpm
// deploy` is pnpm's own workspace copy and `npm deploy` no command, so those two need `run`). Heredoc bodies, quoted
// text and `#` comments are blanked first, so a search for the words (`pgrep -f 'cdk diff|cdk deploy'`) or a doc a
// heredoc writes ships nothing. Ceilings: a deploy by any other command (a project's own CLI, a script named
// otherwise) is not seen, the push or the PR around it usually is; the words as bare arguments (`echo git push`) are.
const DEPLOY = /(?:^|[\s;&|(])(?:cdk|vercel|flyctl|fly|wrangler|firebase|netlify|serverless|sls|(?:pnpm|npm)\s+run|(?:yarn|bun)(?:\s+run)?)\s+deploy\b/
export const shipsWork = (command: string): boolean => {
  const unquoted = blanked(command)
  return /(?:^|[\s;&|(])git\s+push\b/.test(unquoted) || isPrCreate(unquoted) || DEPLOY.test(unquoted)
}

// The PRs a Bash call's `gh pr merge`s name, for landing on merge (relay redesign v3, S6): each by its number or URL,
// quoted or not, with the `-R`/`--repo` it was given (`-Ro/r` too), read from the words after `merge` up to the end of
// that command (`;`, `|`, `&`, a newline), a flag's value skipped; the first other word is the PR, and anything but a
// number or URL names none. The merge is found as shipsWork finds a push, in the command with quotes, heredocs and
// comments blanked, so a commit message or a comment that names one merges nothing; `--help` merges nothing either.
// `repoUnknown`: a `cd`, `pushd` or `GH_REPO=` earlier in the command, and no `-R` or URL, so the number may be another
// repository's than the session's, which is where the mod would ask gh. `gh pr merge` prints nothing on success when
// its output is no terminal, so the command is the only place the PR is named. Ceilings: a merge with no PR named
// (gh's current branch: a `--delete-branch` has left it by the time anyone asks), one named by branch, or by a shell
// variable (`gh pr merge $p` in a loop), is not read; a value flag missing from MERGE_VALUE_FLAGS lets its value be
// read as the PR; a GH_REPO exported in an earlier call is not seen.
const MERGE_VALUE_FLAGS = new Set(['-R', '--repo', '-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit'])
const PR_URL_ONE = /^https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/pull\/\d+$/
const unquote = (w: string): string => w.replace(/^(["'])(.*)\1$/s, '$2')
export type MergedRef = { pr: string; repo?: string; repoUnknown: boolean }
export const prMerges = (command: string): MergedRef[] => {
  const plain = blanked(command)
  return [...plain.matchAll(/(?:^|[\s;&|(])gh\s+pr\s+merge\b([^;|&\n]*)/g)].flatMap(m => {
    const args = m[1] ?? ''
    const at = m.index + m[0].length - args.length
    const words = command.slice(at, at + args.length).match(/\$\([^)]*\)|"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) ?? []
    let pr: string | undefined
    let repo: string | undefined
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i] ?? ''
      if (w === '--help' || w === '-h') return []
      const flag = /^(-R)(.+)$|^(--?[A-Za-z-]+)(?:=(.*))?$/.exec(w)
      if (flag === null) {
        pr ??= unquote(w)
        continue
      }
      const name = flag[1] ?? flag[3] ?? ''
      const value = flag[2] ?? flag[4] ?? (MERGE_VALUE_FLAGS.has(name) ? words[(i += 1)] : undefined)
      if (name === '-R' || name === '--repo') repo = value === undefined ? undefined : unquote(value)
    }
    if (pr === undefined || !(/^\d+$/.test(pr) || PR_URL_ONE.test(pr))) return []
    const moved = /(?:^|[\s;&|(])(?:cd|pushd)\s|(?:^|[\s;&|(])GH_REPO=/.test(plain.slice(0, m.index + 1))
    const repoUnknown = moved && repo === undefined && !PR_URL_ONE.test(pr)
    return [repo === undefined ? { pr, repoUnknown } : { pr, repo, repoUnknown }]
  })
}

// The `owner/name` a GitHub remote, a `-R` value (`o/r`, `github.com/o/r`) or a PR's URL names, in lower case; undefined
// for anything else.
export const repoOf = (text: string): string | undefined => {
  const m = /(?:^|github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/pull\/\d+)?\/?$/.exec(text.trim())
  return m === null ? undefined : `${m[1]}/${m[2]}`.toLowerCase()
}

// Whether `text` cites decision `id` (OWNER-n): by itself as a word, or inside a range the repository's commits write
// (`DOT-65..79`, `DOT-65..DOT-79`, `DOT-150 to DOT-153`). A range is tested, never listed out, so `DOT-1..99999`
// costs nothing.
export const cites = (text: string, id: string): boolean => {
  const m = /^([A-Z][A-Z0-9]{1,11})-(\d+)$/.exec(id)
  if (m === null) return false
  const [, owner = '', n = ''] = m
  const ref = new RegExp(String.raw`\b${owner}-(\d+)(?:(?:\.\.(?:${owner}-)?|\s+(?:to|through)\s+${owner}-)(\d+))?\b`, 'g')
  return [...text.matchAll(ref)].some(r => (r[2] === undefined ? r[1] === n : Number(r[1]) <= Number(n) && Number(n) <= Number(r[2])))
}

// The canvas an Artifact call made or filled, by its URL, so the Links tab says `canvas`: a canvas's
// URL reads as any artifact's. Made: a create from a type (`type_url`) whose result carries the type's
// instructions, which for the Design type name project/canvas.json; its URL is in the result's first words
// ("Created a new Artifact at <url> (version …) from the Artifact type …": all 10 creates in this machine's
// transcripts on 2026-10-15, every one from the Design type). Filled: a publish to its `url` that sends
// project/canvas.json, as its `file_path` or in its `files`; 68 of the 129 publishes to those canvases did, and
// none of the 102 to other artifacts. Ceiling: a create worded otherwise stays `artifact` until such a publish.
const CANVAS_FILE = 'project/canvas.json'

// A publish's `files` as published paths: the tool takes a map keyed by them or a list of `{ path }`.
const publishedPaths = (files: unknown): unknown[] =>
  Array.isArray(files) ? files.map((f: unknown) => (typeof f === 'object' && f !== null && 'path' in f ? f.path : f))
    : typeof files === 'object' && files !== null ? Object.keys(files) : []

export const canvasUrl = (call: { type_url?: string; url?: string; file_path?: string; files?: unknown }, result: string | undefined): string | undefined => {
  if (call.type_url !== undefined) return result?.includes(CANVAS_FILE) ? /\bCreated a new Artifact at (https:\/\/\S+)/.exec(result)?.[1] : undefined
  // a typed artifact's `file_path` is published at its path under `root`, so it ends as that path does
  const sends = `/${call.file_path ?? ''}`.endsWith(`/${CANVAS_FILE}`) || publishedPaths(call.files).includes(CANVAS_FILE)
  return sends ? call.url : undefined
}

// The Bash calls that can change the joined baton's decisions.
export const isRelayCommand = (command: string): boolean => /(?:^|[\s;&|/('"`])relay\s/.test(command)

// `/board task …`: the vault task this session works on (`board task`), read before readParks, which would park
// "task lc01aa" as an item. Alone it reports the task, `--clear` clears it, anything else sets it (the CLI
// refuses an id with whitespace). Ceiling: an item whose text starts with the word "task" needs `/board me task …`.
export type TaskCommand = { verb: 'show' } | { verb: 'clear' } | { verb: 'set'; id: string } | null
export const readTask = (args: string): TaskCommand => {
  const m = /^\s*task(?:\s+([\s\S]*))?$/i.exec(args)
  if (m === null) return null
  const rest = (m[1] ?? '').trim()
  return rest === '' ? { verb: 'show' } : rest.toLowerCase() === '--clear' ? { verb: 'clear' } : { verb: 'set', id: rest }
}

// `/board close`: the board's panes, all at once (session-board/DOT-173), read before readParks as `task` is. The bare
// word only, in any case as `task` is: `close the door` and `closed` are items, as any text is, and `/board me
// close` parks the word itself.
export const isClose = (args: string): boolean => /^\s*close\s*$/i.test(args)

// `/board edit <id> <text>`: a parked item's words replaced in place (`board edit`, session-board/DOT-203), read
// before readParks as `task` and `close` are. The word, in any case as they are, then a number: the rest is the
// text, one item whatever its lines, since they are the item's own words and not a list to split; none is an
// edit the CLI refuses as empty, not a park of "edit 3". Ceiling: an item that starts with "edit" and a number
// ("edit 3 files") needs `/board me edit 3 files`; "edit" alone, or before a word, parks as any text does.
export type EditCommand = { id: number; text: string } | null
export const readEdit = (args: string): EditCommand => {
  const m = /^\s*edit\s+(\d+)(?:\s+([\s\S]*))?$/i.exec(args)
  return m === null ? null : { id: Number(m[1]), text: (m[2] ?? '').trim() }
}

// A parked item is for the agent (words to send it later) or for the person. The kinds before these (2026-11) stay
// words for them, so an old habit, an old tool call and a stored row all still name one: `prompt` was the agent's,
// `todo` and `later` the person's. The words are what /board, the park tool and a stored board's `kind` say, so
// one table reads all three.
export type Kind = 'agent' | 'me'
const KIND_WORDS: ReadonlyMap<string, Kind> = new Map([['agent', 'agent'], ['me', 'me'], ['prompt', 'agent'], ['todo', 'me'], ['later', 'me']])
/** The kind a word names, an old one included, or undefined: case as written, so `Me` is not one. */
export const parkKind = (word: unknown): Kind | undefined => (typeof word === 'string' ? KIND_WORDS.get(word) : undefined)
/** A kind as a chip or a row says it. */
export const KIND_LABEL: Record<Kind, string> = { agent: 'For the agent', me: 'For me' }

// `/board`'s arguments as the items they park, not one per line: the person's own two-line park was one
// thought, and a pasted list still parks as separate items when its lines are marked. The first line
// starts an item, and so does each line that begins with a list marker (`-`, `*`, `•`, `1.`, `1)`, taken off the
// text) or a kind word (KIND_WORDS); any other line, a blank one included, continues the item above, newline-joined,
// so an unmarked list is one item. A kind word is lowercase, or in any case before a colon ("Me:"): a capital that
// starts a sentence ("Todo sessions and bar", parked 2026-10-16) is the text's. The two new words start lines of
// prose far more often than the old ones ("remind\nme to call bob", "- agent sdk bump"), so a bare `agent` or `me`
// counts only at the very start of the arguments (`/board agent <text>`); after that they need the colon. A comma may follow a lowercase one,
// and a marker may come before it ("- me fix x"). An `agent` word takes the rest of the text whole, its lines
// included, as one item for the agent; every item before it is for the person, `me` named or not. A line that is
// only a kind word starts an item that the plain lines right under it fill, so alone it parks nothing. None parks
// nothing: `/board` and `/board me` open the board. Ceilings: a line opening with a lowercase kind word in prose
// ("later we could…", "me and Sam…") starts an item of that kind; a number ending a sentence at a line's start
// ("2026. was…") reads as a marker; a nested bullet is an item of its own.
export type Park = { kind: Kind; text: string }
const MARKER = /^\s*(?:[-*•]|\d+[.)])\s+/
const KIND_WORD = /^([a-z]+)(?:(:)|(?=[\s,]|$))[:,\s]*(.*)$/i

// A line's kind word and what follows it, when the line starts with one (its marker already off). `first`: the very
// first line of the arguments, so a bare `agent` or `me` may name the kind; a paste that opens on a blank line has none.
const COLON_ONLY_LATER = new Set(['agent', 'me'])
const kindOf = (line: string, first: boolean): { kind: Kind; rest: string } | undefined => {
  const m = KIND_WORD.exec(line.trimStart())
  const word = m?.[1]
  const kind = parkKind(word?.toLowerCase())
  if (m === null || kind === undefined || word === undefined) return undefined
  const colon = m[2] !== undefined
  if (!colon && (word !== word.toLowerCase() || (!first && COLON_ONLY_LATER.has(word)))) return undefined
  return { kind, rest: (m[3] ?? '').trim() }
}

export const readParks = (args: string): Park[] => {
  const lines = args.split(/\r?\n/)
  const items: { kind: Kind; lines: string[] }[] = []
  for (const [n, line] of lines.entries()) {
    const marker = MARKER.exec(line)?.[0] ?? ''
    const body = line.slice(marker.length)
    const named = kindOf(body, n === 0)
    const current = items.at(-1)
    if (current !== undefined && marker === '' && named === undefined) {
      current.lines.push(line.trimEnd())
      continue
    }
    if (current === undefined && line.trim() === '') continue
    if (named?.kind === 'agent') {
      items.push({ kind: 'agent', lines: [named.rest, ...lines.slice(n + 1)] })
      break
    }
    items.push({ kind: 'me', lines: [named?.rest ?? body] })
  }
  return items.map(i => ({ kind: i.kind, text: i.lines.join('\n').trim() })).filter(p => p.text !== '')
}

// Text the park tool refuses (session-board/DOT-151): nothing to park, or a placeholder. Worktree subagents parked empty
// "placeholder" todos on the person's board as filler while they waited. Small on purpose: no word with a letter or a
// digit in it ("…", "---", ""), or only placeholder words ("placeholder", "TODO", "tbd."). Not a word count: a short
// item is often real ("review micro-compaction"). Ceiling: a placeholder said in other words ("waiting on the build")
// passes, and a real item made only of these words ("todo: test") is refused; refusing a subagent's call (register.tsx)
// is the main guard.
const PLACEHOLDER_WORDS = new Set(['placeholder', 'todo', 'tbd', 'tba', 'fixme', 'wip', 'filler', 'xxx', 'n/a', 'test'])
export const isPlaceholder = (text: string): boolean => {
  const words = text.toLowerCase().split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(w => w !== '')
  return words.every(w => PLACEHOLDER_WORDS.has(w))
}

// What `board ask` said on stderr (board.py cmd_ask, settle_label), as toast lines: every notice, since one
// asking can close several older rows of its label or clash with several. A row closed as asked again, and a
// settled one an asking did not reopen, name the way back.
const NOTICE = /^board: notice: (?:clash: (Q\d+) is already open as "(.*)"|reasked: (Q\d+) #(\d+) "(.*)" -> #(\d+)|settled: (Q\d+) #(\d+) "(.*)" was (\w+); not reopened)$/gm
export const askNotices = (stderr: string): string[] => [...stderr.matchAll(NOTICE)].map(m => (m[1] !== undefined
  ? `${m[1]} asked again while an older ${m[1]} (${m[2]}) is still open; answer by key words, or drop one`
  : m[3] !== undefined
    ? `closed ${m[3]} #${m[4]} (${m[5]}) as asked again in #${m[6]}; \`board reopen ${m[4]}\` puts it back`
    : `${m[7]} #${m[8]} (${m[9]}) was ${m[10]}, so listing it again did not reopen it; \`board reopen ${m[8]}\` puts it back`))

// A flag's value in one command, `--flag v` or `--flag=v`, quoted or not: the last one, as argparse keeps it.
// Ceiling: argparse also takes an abbreviated flag (`--lab Relayed`), which this does not read; nothing writes one.
const flagValue = (command: string, flag: string): string | undefined =>
  [...command.matchAll(new RegExp(String.raw`--${flag}(?:=|\s+)['"]?(\w+)`, 'g'))].at(-1)?.[1]

// `relay decide … --from Q<n>` (or `--from=Q<n>`) answers that question too, every one of them in a command
// that records several (`relay decide … && relay decide …`, or one per line): reading only the first left the
// others open on the board, where a later "your picks" swept them up. Quoted text is blanked first so a
// `--from Q1` inside `--why "…"` is not read, unless the quotes hold only a Q label, `Relayed` or an `Agent`
// label (`"Agent: claude"`: the word alone, or the word, a colon and one name; `--why "Agent: as --from Q9
// said"` is prose and is blanked); a backslash-newline
// continues a line, a newline ends a command as `;` does. A label recorded twice is answered once: a second
// `board answer Q1` would close an older open Q1 too. A `--label Relayed` decision answers nothing:
// it records another session's account of the person's answer, context until the person confirms it here.
const decides = (command: string): Array<{ from: string | undefined; label: string | undefined }> => {
  const unquoted = command.replace(/\\\n/g, ' ').replace(/"[^"]*"|'[^']*'/g, m => (/^["'](?:Q\d+|Relayed|Agent(?::\s*[^\s"']+)?)["']$/.test(m) ? m : '""'))
  return [...unquoted.matchAll(/(?:^|[\s;&|/(`])relay\s+decide\b[^;&|\n]*/g)]
    .map(m => ({ from: /^Q\d+/.exec(flagValue(m[0], 'from') ?? '')?.[0], label: flagValue(m[0], 'label') }))
}
export const decidedFrom = (command: string): string[] =>
  [...new Set(decides(command).flatMap(d => (d.label === 'Relayed' || d.from === undefined ? [] : [d.from])))]

// The labels an `--label Agent` decision answers (the default label, and User, are the person's): the agent's
// own close, which the judge log keeps apart from the person's corrections (session-board/DOT-201).
export const agentDecidedFrom = (command: string): string[] =>
  [...new Set(decides(command).flatMap(d => (d.label === 'Agent' && d.from !== undefined ? [d.from] : [])))]

'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FiZap } from 'react-icons/fi';
import { Button, Card, RadioGroup } from '@/components/ui';
import type { Question } from '@/lib/report/draft';

/** Civique's own questions are translated by id. The model writes its own in English, and only for English pages. */
function useQuestionText(builtIn: boolean) {
  const t = useTranslations('report.question');
  return (question: Question) => {
    const known = builtIn && t.has(`${question.id}.prompt` as 'size.prompt');
    return {
      prompt: known ? t(`${question.id}.prompt` as 'size.prompt') : question.prompt,
      reason: known ? t(`${question.id}.reason` as 'size.reason') : question.reason,
      option: (index: number) => (known ? t(`${question.id}.${index}` as 'size.0') : question.options[index]),
    };
  };
}

type Props = { questions: Question[]; builtIn: boolean; answers: Record<string, string>; onAnswer: (id: string, value: string) => void; /** Only when the AI has already looked at the photo. */ onAskAgain?: () => void; asking: boolean };

/** Up to five optional questions, one at a time, then a summary. */
export function QuestionFlow({ questions, builtIn, answers, onAnswer, onAskAgain, asking }: Props) {
  const t = useTranslations('report');
  const words = useQuestionText(builtIn);
  const answered = questions.filter((question) => answers[question.id]);
  // Coming back to this step shows the summary, not the first question again.
  const [at, setAt] = useState(answered.length ? questions.length : 0);
  const top = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => { if (moved.current) top.current?.focus(); }, [at]);
  const go = (next: number) => { moved.current = true; setAt(next); };
  const question = questions[at];

  if (!question) return <Card title={t('questionsDone')} description={t('answeredCount', { count: answered.length, total: questions.length })}><div className="cq-stack" ref={top} tabIndex={-1}>
    {answered.length > 0 && <dl className="cq-dl">{answered.map((item) => <div key={item.id}><dt>{words(item).prompt}</dt><dd>{words(item).option(item.options.indexOf(answers[item.id]))}</dd></div>)}</dl>}
    <div className="cq-row"><Button type="button" variant="secondary" size="sm" onClick={() => go(0)}>{t('questionsAgain')}</Button>{onAskAgain && answered.length > 0 && <Button type="button" variant="secondary" size="sm" icon={FiZap} isLoading={asking} onClick={onAskAgain}>{t('insights.again')}</Button>}</div>
  </div></Card>;

  const { prompt, reason, option } = words(question);
  return <Card title={t('questions', { count: questions.length })} description={t('questionsHint')}><div className="cq-stack" ref={top} tabIndex={-1} role="group" aria-label={t('questionOf', { current: at + 1, total: questions.length })}>
    <p className="cq-small cq-muted">{t('questionOf', { current: at + 1, total: questions.length })}</p>
    <div className="cq-stack" data-gap="1"><RadioGroup key={question.id} label={prompt} value={answers[question.id] ?? ''} onChange={(value) => onAnswer(question.id, value)} options={question.options.map((value, index) => ({ value, label: option(index) }))} />{reason && <p className="cq-hint">{reason}</p>}</div>
    <div className="cq-row" data-between><Button type="button" variant="ghost" size="sm" disabled={at === 0} onClick={() => go(at - 1)}>{t('questionBack')}</Button><Button type="button" variant="secondary" size="sm" onClick={() => go(at + 1)}>{t(!answers[question.id] ? 'questionSkip' : at + 1 < questions.length ? 'questionNext' : 'questionFinish')}</Button></div>
  </div></Card>;
}

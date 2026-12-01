import { useMemo, useState } from 'react';
import { Activity, ArrowUpRight, BookOpen, Check, MessageCircle, RefreshCw, Target, TrendingUp } from 'lucide-react';

const categoryLabels = {
  verb_tense: 'Verb tense',
  articles: 'Articles',
  prepositions: 'Prepositions',
  word_order: 'Word order',
  agreement: 'Agreement',
  vocabulary: 'Vocabulary',
  spelling: 'Spelling',
  other: 'Other',
};

function MetricCard({ icon: Icon, label, value, note, accent }) {
  return (
    <article className={`metric-card ${accent}`}>
      <div className="metric-icon"><Icon size={18} /></div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      <div className="metric-note">{note}</div>
    </article>
  );
}

export default function Dashboard({ data, loading, error, realtimeError, onRefresh, onStartPractice, onUpdateMistake }) {
  const [updatingId, setUpdatingId] = useState('');
  const [actionError, setActionError] = useState('');
  const activityMax = useMemo(() => Math.max(1, ...(data?.activity || []).map(day => day.turns)), [data]);

  async function toggleMastered(mistake) {
    setUpdatingId(mistake.id);
    setActionError('');
    try {
      await onUpdateMistake(mistake.id, !mistake.mastered);
    } catch (updateError) {
      setActionError(updateError.message);
    } finally {
      setUpdatingId('');
    }
  }

  if (!data) {
    if (loading) return <div className="dashboard-page"><div className="dashboard-loading">Loading your learning dashboard…</div></div>;
    return (
      <div className="dashboard-page">
        <section className="dashboard-unavailable">
          <div className="eyebrow">LEARNING OVERVIEW</div>
          <h1>Dashboard unavailable</h1>
          <p>{error || 'Your learning data could not be loaded.'}</p>
          <button className="primary" onClick={onRefresh}><RefreshCw size={15} /> Try again</button>
        </section>
      </div>
    );
  }

  return (
    <div className="dashboard-page">
      <section className="dashboard-hero">
        <div>
          <div className="eyebrow">LEARNING OVERVIEW</div>
          <h1>Welcome back, {data?.profile?.name?.split(' ')[0] || 'Learner'}</h1>
          <p>See your practice, progress, and the skills you are building.</p>
        </div>
        <div className="dashboard-hero-actions">
          <button className="settings-chip refresh-button" onClick={onRefresh} disabled={loading} aria-label="Refresh dashboard"><RefreshCw size={15} /> Refresh</button>
          <button className="primary dashboard-cta" onClick={onStartPractice}><MessageCircle size={16} /> Start practice <ArrowUpRight size={15} /></button>
        </div>
      </section>

      {(error || actionError || realtimeError) && <div className="inline-error">{error || actionError || realtimeError}</div>}

      <section className="dashboard-metrics" aria-label="Learning summary">
        <MetricCard icon={MessageCircle} label="Conversations" value={data?.summary?.conversations ?? 0} note="Practice sessions" accent="mint" />
        <MetricCard icon={Activity} label="Practice turns" value={data?.summary?.turns ?? 0} note={`${data?.summary?.activeDays ?? 0} active days this week`} accent="blue" />
        <MetricCard icon={Target} label="Corrections" value={data?.summary?.corrections ?? 0} note={`${data?.summary?.correctionFreePercent ?? 0}% correction-free turns`} accent="violet" />
        <MetricCard icon={Check} label="Mistakes mastered" value={data?.summary?.mastered ?? 0} note={`${data?.summary?.masteryPercent ?? 0}% of tracked mistakes`} accent="gold" />
      </section>

      <section className="dashboard-content-grid">
        <article className="dashboard-card activity-card">
          <div className="dashboard-card-heading">
            <div><div className="eyebrow">CONSISTENCY</div><h2>Practice activity</h2></div>
            <span className="card-icon"><TrendingUp size={18} /></span>
          </div>
          <div className="activity-chart">
            {(data?.activity || []).map(day => (
              <div className="activity-day" key={day.date} title={`${day.turns} practice turns`}>
                <span className="activity-count">{day.turns || ''}</span>
                <div className="activity-track"><div className="activity-bar" style={{ height: `${Math.max(5, (day.turns / activityMax) * 100)}%` }} /></div>
                <span className="activity-label">{day.label}</span>
              </div>
            ))}
          </div>
          <div className="chart-caption">Your last seven days of practice</div>
        </article>

        <article className="dashboard-card grammar-card">
          <div className="dashboard-card-heading">
            <div><div className="eyebrow">SKILL BUILDING</div><h2>Grammar progress</h2></div>
            <span className="card-icon"><BookOpen size={18} /></span>
          </div>
          {data?.grammarProgress?.length ? (
            <div className="grammar-list">
              {data.grammarProgress.map(item => {
                const progress = item.total ? Math.round((item.mastered / item.total) * 100) : 0;
                return (
                  <div className="grammar-item" key={item.category}>
                    <div className="grammar-item-heading"><strong>{categoryLabels[item.category] || item.category}</strong><span>{item.mastered}/{item.total} mastered</span></div>
                    <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="dashboard-empty compact"><BookOpen size={20} /><span>Grammar insights will appear as you practice.</span></div>
          )}
        </article>
      </section>

      <section className="dashboard-card mistakes-card">
        <div className="dashboard-card-heading">
          <div><div className="eyebrow">REVIEW</div><h2>Recent corrections</h2></div>
          <span className="mistake-total">{data?.recentMistakes?.length || 0} recent</span>
        </div>
        {data?.recentMistakes?.length ? (
          <div className="mistakes-list">
            {data.recentMistakes.map(mistake => (
              <article className={`mistake-item ${mistake.mastered ? 'is-mastered' : ''}`} key={mistake.id}>
                <div className="mistake-copy">
                  <div className="mistake-category">{categoryLabels[mistake.category] || mistake.category}</div>
                  <div className="mistake-sentences"><del>{mistake.originalText}</del><span aria-hidden="true">→</span><strong>{mistake.correctedText}</strong></div>
                  <p>{mistake.explanation}</p>
                </div>
                <button className={`mastered-button ${mistake.mastered ? 'complete' : ''}`} onClick={() => toggleMastered(mistake)} disabled={updatingId === mistake.id}>
                  <Check size={14} /> {updatingId === mistake.id ? 'Saving' : mistake.mastered ? 'Learned' : 'Mark learned'}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="dashboard-empty"><span className="empty-icon"><Target size={20} /></span><strong>Your correction history starts here</strong><span>Start a conversation and your tutor will track useful learning points.</span><button className="text-button" onClick={onStartPractice}>Start practicing <ArrowUpRight size={14} /></button></div>
        )}
      </section>
    </div>
  );
}

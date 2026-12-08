package ch.silvanbrors.dailydescent.run;

/** best/rank/total are null for a DNF. quests: daily quests (and the bonus) this run finished, their coins already in coins. */
public record RunResult(Long best, Long rank, Long total, long coins, java.util.List<ch.silvanbrors.dailydescent.quest.QuestService.Done> quests) {
}

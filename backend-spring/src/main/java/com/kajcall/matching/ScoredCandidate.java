package com.kajcall.matching;

import com.kajcall.domain.Worker;

/** A worker with its distance and (blended) match score for one job. */
public record ScoredCandidate(Worker worker, double distanceKm, int etaMin, double heuristicScore,
                              Double mlScore, double finalScore) {
}

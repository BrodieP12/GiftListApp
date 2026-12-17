/**
 * "Your gift": where a gift you reserved has got (Reserved, Bought,
 * Delivered), with the button for the next step and "Release this gift".
 * Shown in the item sheet to the person who reserved it, while the
 * claim-stages flag is on. The list owner never sees it.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ClaimStage, ItemClaim } from '../../types/models';
import { ThemeColors, useAppTheme } from '../../theme/ThemeContext';
import {
  CLAIM_STAGES,
  STAGE_LABELS,
  nextStage,
  shortDate,
  stageHint,
  stageOf,
  stageReachedAt,
} from '../../utils/claimStages';

interface Props {
  claim: ItemClaim;
  onSetStage: (stage: ClaimStage) => void;
  onRelease: () => void;
}

const NEXT_LABELS: Record<ClaimStage, string> = {
  reserved: 'Mark as bought',
  bought: 'Mark as delivered',
  delivered: '',
};

/** The stepper card for a gift the viewer reserved. */
export const ClaimStageCard = ({ claim, onSetStage, onRelease }: Props) => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const stage = stageOf(claim);
  const reached = CLAIM_STAGES.indexOf(stage);
  const next = nextStage(stage);

  return (
    <View style={[styles.card, { backgroundColor: colors.background, borderColor: colors.border }]} testID="claim-stage-card">
      <Text style={[styles.heading, { color: colors.textDim }]}>Your gift</Text>

      <View style={styles.steps}>
        {CLAIM_STAGES.map((s, i) => {
          const done = i <= reached;
          return (
            <View key={s} style={styles.step} accessible accessibilityLabel={`${STAGE_LABELS[s]}${done ? ', done' : ''}`}>
              <View style={styles.dotRow}>
                <View
                  style={[
                    styles.line,
                    { backgroundColor: i === 0 ? 'transparent' : i <= reached ? colors.primary : colors.border },
                  ]}
                />
                <View
                  style={[
                    styles.dot,
                    { borderColor: done ? colors.primary : colors.border, backgroundColor: done ? colors.primary : colors.card },
                  ]}
                />
                <View
                  style={[
                    styles.line,
                    { backgroundColor: i === CLAIM_STAGES.length - 1 ? 'transparent' : i < reached ? colors.primary : colors.border },
                  ]}
                />
              </View>
              <Text style={[styles.stepLabel, { color: done ? colors.text : colors.textDim }]}>{STAGE_LABELS[s]}</Text>
              <Text style={[styles.stepDate, { color: colors.textDim }]} testID={`claim-stage-date-${s}`}>
                {done ? shortDate(stageReachedAt(claim, s)) ?? '' : '—'}
              </Text>
            </View>
          );
        })}
      </View>

      <Text style={[styles.hint, { color: colors.textDim }]} testID="claim-stage-hint">{stageHint(claim)}</Text>

      {next && (
        <TouchableOpacity
          style={[styles.nextBtn, { backgroundColor: colors.primary }]}
          onPress={() => onSetStage(next)}
          accessibilityRole="button"
          testID="claim-stage-next"
        >
          <Text style={[styles.nextBtnText, { color: colors.onPrimary }]}>{NEXT_LABELS[stage]}</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        style={styles.releaseBtn}
        onPress={onRelease}
        accessibilityRole="button"
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        testID="claim-stage-release"
      >
        <Text style={[styles.releaseText, { color: colors.dangerText }]}>Release this gift</Text>
      </TouchableOpacity>
    </View>
  );
};

/** Styles, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  heading: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  steps: {
    flexDirection: 'row',
  },
  step: {
    flex: 1,
    alignItems: 'center',
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    marginBottom: 6,
  },
  line: {
    flex: 1,
    height: 2,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  stepLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  stepDate: {
    fontSize: 11,
    marginTop: 2,
  },
  hint: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 12,
  },
  nextBtn: {
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  nextBtnText: {
    fontWeight: 'bold',
    fontSize: 15,
  },
  releaseBtn: {
    alignSelf: 'center',
    marginTop: 10,
    paddingVertical: 4,
  },
  releaseText: {
    fontSize: 14,
    fontWeight: '600',
  },
});

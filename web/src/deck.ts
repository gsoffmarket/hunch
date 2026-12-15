/**
 * The prompt deck. The contract offers two card indexes per round, so the
 * length must equal Hunch.DECK_SIZE (24). Each card is a pair of opposites:
 * the dial runs from the left word at 0 to the right word at 63.
 */
export const DECK: readonly (readonly [left: string, right: string])[] = [
  ['Cold', 'Hot'],
  ['Underrated', 'Overrated'],
  ['Useless', 'Useful'],
  ['Quiet', 'Loud'],
  ['Cheap', 'Expensive'],
  ['Boring', 'Thrilling'],
  ['Smells bad', 'Smells great'],
  ['Easy to spell', 'Hard to spell'],
  ['Normal', 'Weird'],
  ['Fragile', 'Indestructible'],
  ['Old-fashioned', 'Futuristic'],
  ['Sad song', 'Happy song'],
  ['Terrible pizza topping', 'Perfect pizza topping'],
  ['Snack', 'Full meal'],
  ['Villain', 'Hero'],
  ['Forgettable', 'Unforgettable'],
  ['Rare', 'Everywhere'],
  ['Bad first date', 'Great first date'],
  ['Relaxing job', 'Stressful job'],
  ['Tastes like nothing', 'Tastes like everything'],
  ['Safe hobby', 'Dangerous hobby'],
  ['Mildly annoying', 'Unbearable'],
  ['For kids', 'For grandparents'],
  ['Overpriced', 'A steal'],
];

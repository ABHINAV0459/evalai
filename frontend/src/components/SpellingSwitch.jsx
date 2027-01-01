import { Switch } from './ui';

/* Turns the built-in spelling rule on or off for a whole exam. The rule itself is in backend/spelling.py. */
export function SpellingSwitch(props) {
  return (
    <Switch
      label="Spelling counts"
      hint="5 to 9 different spelling mistakes in one answer cost 10% of the question’s marks and 10 or more cost 20%, rounded down to whole marks, so questions under 5 marks lose nothing."
      {...props}
    />
  );
}

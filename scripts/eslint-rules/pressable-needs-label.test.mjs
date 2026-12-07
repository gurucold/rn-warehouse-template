// WH-271: the pressable-needs-label rule, with ESLint's RuleTester on node:test (scripts/*.test.mjs run with `node --test`).
import { RuleTester } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import rule from './pressable-needs-label.mjs';

const tester = new RuleTester({
  languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

const bad = (code, name = 'Pressable', options) => ({
  code,
  ...(options ? { options } : {}),
  errors: [{ messageId: 'missingLabel', data: { name } }],
});

tester.run('pressable-needs-label', rule, {
  valid: [
    '<Pressable testID="save" onPress={f} />',
    '<Pressable accessibilityLabel="Save" onPress={f} />',
    '<TouchableOpacity accessibilityLabel={t("save")} onPress={f} />',
    '<Pressable onPress={f}><Text>Save</Text></Pressable>',
    '<Pressable onPress={f}><View><AppText>Save</AppText></View></Pressable>',
    '<Pressable onPress={f}>Save</Pressable>',
    '<Pressable onPress={f}><Icon accessibilityLabel="Close" name="x" /></Pressable>',
    '<Pressable onPress={f}><View><Icon testID="close-icon" name="x" /></View></Pressable>',
    // exemption marker: a backdrop or scrim left out of the accessibility tree on purpose
    '<Pressable style={styles.scrim} onPress={onClose} accessible={false} />',
    // a spread may carry the label
    '<Pressable {...rest} onPress={f} />',
    // the app's Button labels itself from its required text children, so it is not checked by default
    '<Button onPress={f}>{label}</Button>',
    // a configured wrapper labelled by its text
    { code: '<DialogButton onPress={f}>Save</DialogButton>', options: [{ components: ['DialogButton'] }] },
    // not pressables
    '<View onPress={f} />',
    '<Text>Save</Text>',
    // a configured wrapper with a label
    { code: '<DialogButton testID="ok" onPress={f} />', options: [{ components: ['DialogButton'] }] },
  ],
  invalid: [
    bad('<Pressable onPress={f} />'),
    bad('<Pressable onPress={f}><Icon name="x" /></Pressable>'),
    bad('<Pressable onPress={f}>{label}</Pressable>'),
    bad('<TouchableOpacity style={s} onPress={f}><View /></TouchableOpacity>', 'TouchableOpacity'),
    bad('<TouchableHighlight onPress={f} />', 'TouchableHighlight'),
    bad('<RN.Pressable onPress={f} />'),
    // accessible={true} or a variable is not the marker
    bad('<Pressable accessible={true} onPress={f} />'),
    bad('<Pressable accessible={hidden} onPress={f} />'),
    // importantForAccessibility alone is not the marker
    bad('<Pressable importantForAccessibility="no" onPress={f} />'),
    // an app wrapper named in the options, without any label
    bad('<DialogButton onPress={f} />', 'DialogButton', [{ components: ['DialogButton'] }]),
    // a nested pressable is reported on its own
    {
      code: '<Pressable testID="outer"><Pressable onPress={f} /></Pressable>',
      errors: [{ messageId: 'missingLabel', data: { name: 'Pressable' } }],
    },
  ],
});

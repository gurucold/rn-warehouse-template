// WH-271: every pressable carries a test identifier or an accessibility label.
// The test tool and a screen reader find an element by its label or identifier; a pressable with neither can only be
// tapped by coordinates and cannot be used with TalkBack. The rule reports a pressable element that has none of:
//   - a `testID` or `accessibilityLabel` prop (or a spread `{...props}`, which may carry one);
//   - a labelled child: text, a <...Text> element, or any descendant with `testID` or `accessibilityLabel`;
//   - the exemption marker `accessible={false}`: the element is explicitly left out of the accessibility tree (a backdrop
//     or scrim behind a sheet). The marker is a deliberate prop, never silence.
// Label wording is Design's; the rule only checks that one is there.
const DEFAULT_COMPONENTS = [
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
  'TouchableNativeFeedback',
];
// The app's own wrappers are added through the `components` option. src/components/ui/Button.tsx is not one of them: its
// required `children: string` is its label (accessibilityLabel falls back to it), so it cannot be unlabelled.
const LABEL_PROPS = new Set(['testID', 'accessibilityLabel']);

const nameOf = (nameNode) => {
  if (nameNode.type === 'JSXIdentifier') return nameNode.name;
  if (nameNode.type === 'JSXMemberExpression') return nameNode.property.name;
  return '';
};

const hasLabelProp = (opening) =>
  opening.attributes.some(
    (a) => a.type === 'JSXSpreadAttribute' || (a.type === 'JSXAttribute' && a.name.type === 'JSXIdentifier' && LABEL_PROPS.has(a.name.name)),
  );

const isExempt = (opening) =>
  opening.attributes.some(
    (a) =>
      a.type === 'JSXAttribute' &&
      a.name.name === 'accessible' &&
      a.value?.type === 'JSXExpressionContainer' &&
      a.value.expression.type === 'Literal' &&
      a.value.expression.value === false,
  );

const childIsLabelled = (child) => {
  if (child.type === 'JSXText') return child.value.trim() !== '';
  if (child.type === 'JSXExpressionContainer') return child.expression.type === 'Literal' && String(child.expression.value).trim() !== '';
  if (child.type === 'JSXFragment') return child.children.some(childIsLabelled);
  if (child.type !== 'JSXElement') return false;
  const open = child.openingElement;
  if (/Text$/.test(nameOf(open.name)) || hasLabelProp(open)) return true;
  return child.children.some(childIsLabelled);
};

export default {
  meta: {
    type: 'problem',
    schema: [{ type: 'object', properties: { components: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }],
    messages: {
      missingLabel:
        '<{{name}}> needs a testID or an accessibilityLabel, or a labelled child, so the test tool and a screen reader can find it (WH-271). A backdrop or scrim that is not meant to be read takes accessible={false}.',
    },
  },
  create(context) {
    const names = new Set([...DEFAULT_COMPONENTS, ...(context.options[0]?.components ?? [])]);
    return {
      JSXElement(node) {
        const open = node.openingElement;
        const name = nameOf(open.name);
        if (!names.has(name)) return;
        if (hasLabelProp(open) || isExempt(open) || node.children.some(childIsLabelled)) return;
        context.report({ node: open, messageId: 'missingLabel', data: { name } });
      },
    };
  },
};

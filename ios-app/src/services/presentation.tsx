import React, { type ReactNode } from 'react';
import {
  Alert, Text as NativeText, TextInput as NativeTextInput, View as NativeView, Pressable as NativePressable, ScrollView as NativeScrollView, StyleSheet,
  type TextProps, type TextInputProps, type ViewProps, type PressableProps, type ScrollViewProps, type StyleProp, type TextStyle, type ViewStyle
} from 'react-native';
import { translateBeBoss, type BeBossLanguage, type BeBossTheme } from './localization';

let language: BeBossLanguage = 'en';
let theme: BeBossTheme = 'SYSTEM';
let systemScheme: 'light' | 'dark' = 'light';

export function setBeBossPresentation(nextLanguage: BeBossLanguage, nextTheme: BeBossTheme, nextSystemScheme: 'light' | 'dark'): void {
  language = nextLanguage;
  theme = nextTheme;
  systemScheme = nextSystemScheme;
}
export function isBeBossDarkTheme(): boolean {
  return theme === 'DARK' || (theme === 'SYSTEM' && systemScheme === 'dark');
}

export function translateBeBossCurrent(value: string): string {
  return translateBeBoss(value, language);
}

export function showBeBossAlert(...args: Parameters<typeof Alert.alert>): void {
  const [title, message, buttons, options] = args;
  const localizedButtons = buttons?.map(button => ({
    ...button,
    text: button.text ? translateBeBoss(button.text, language) : button.text
  }));
  Alert.alert(
    translateBeBoss(title || '', language),
    message ? translateBeBoss(message, language) : message,
    localizedButtons,
    options
  );
}
function translateNode(node: ReactNode): ReactNode {
  if (typeof node === 'string') return translateBeBoss(node, language);
  if (Array.isArray(node)) return node.map(translateNode);
  if (React.isValidElement(node)) {
    const element = node as React.ReactElement<{ children?: ReactNode }>;
    return React.cloneElement(element, { children: translateNode(element.props.children) });
  }
  return node;
}
function darkColour(value: unknown): unknown {
  if (typeof value !== 'string' || !isBeBossDarkTheme()) return value;
  const map: Record<string,string> = {
    '#f6f7f9':'#111923','#ffffff':'#182330','#fff':'#182330','white':'#182330',
    '#fcfcfd':'#1b2836','#17191d':'#f3f6fa','#626b78':'#b3bfcc','#9199a4':'#8d9aab',
    '#e7eaf0':'#334252','#dfe4eb':'#354658','#e6e9ee':'#334252',
    '#fff0e8':'#3a2c20','#18243a':'#0a121e','#25334c':'#24364a',
    '#fff1f1':'#3c2429','#effaf3':'#1c352b','#fef3e8':'#3a2c20',
    '#fff7ed':'#3a2c20','#f5f5f5':'#202b38','#f0f0f0':'#263341',
    '#f8fafc':'#17212e','#f1f5f9':'#202b38'
  };
  return map[value.toLowerCase()] || value;
}
function themedStyle<T extends TextStyle | ViewStyle>(style: StyleProp<T>, kind: 'text'|'view'|'input'): StyleProp<T> {
  const flat = StyleSheet.flatten(style as StyleProp<any>);
  if (!flat || !isBeBossDarkTheme()) return style;
  const next: Record<string,unknown> = { ...flat };
  if (kind === 'view') next.backgroundColor = darkColour(next.backgroundColor);
  else next.color = darkColour(next.color);
  next.borderColor = darkColour(next.borderColor);
  return next as StyleProp<T>;
}
export function BeBossText(props: TextProps): React.JSX.Element {
  return <NativeText {...props} style={themedStyle(props.style,'text')}>{translateNode(props.children)}</NativeText>;
}
export function BeBossView(props: ViewProps): React.JSX.Element {
  return <NativeView {...props} style={themedStyle(props.style,'view')} />;
}
export function BeBossTextInput(props: TextInputProps): React.JSX.Element {
  return <NativeTextInput {...props}
    placeholder={props.placeholder ? translateBeBoss(props.placeholder,language) : props.placeholder}
    placeholderTextColor={darkColour(props.placeholderTextColor) as string || (isBeBossDarkTheme() ? '#8d9aab' : undefined)}
    style={themedStyle(props.style,'input')} />;
}

export function BeBossPressable(props: PressableProps): React.JSX.Element {
  const style = typeof props.style === 'function'
    ? (state: any) => themedStyle((props.style as (state: any) => StyleProp<ViewStyle>)(state), 'view')
    : themedStyle(props.style as StyleProp<ViewStyle>, 'view');
  return <NativePressable {...props} style={style} />;
}
export function BeBossScrollView(props: ScrollViewProps): React.JSX.Element {
  return <NativeScrollView {...props} style={themedStyle(props.style as StyleProp<ViewStyle>, 'view')} />;
}

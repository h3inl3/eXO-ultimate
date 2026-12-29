import { useEffect, type ReactNode } from 'react';
import { ActionSheetIOS, ActivityIndicator, Modal, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { ON_ORANGE } from '@exo/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from './theme';

/** True at the accessibility text sizes, where rows need to stack to fit. */
export const useBigText = () => useWindowDimensions().fontScale > 1.5;

/** A screen's name. Grows about as far as the system's own large titles do. */
export function Title({ children }: { children: string }) {
  return <Text accessibilityRole="header" maxFontSizeMultiplier={1.8} style={{ color: useTheme().text, fontSize: 28, fontWeight: '700' }}>{children}</Text>;
}

/** 52pt-tall button; `primary` is the orange call to action, `fixed` is for a spot that can't grow with the text. */
export function Button({
  label, onPress, primary, disabled, fixed,
}: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; fixed?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        minHeight: 52,
        paddingHorizontal: fixed ? 8 : 18,
        paddingVertical: fixed ? 0 : 8,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? t.orange : t.surface,
        borderWidth: primary ? 0 : 1.5,
        borderColor: t.line,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      })}
    >
      <Text numberOfLines={fixed ? 1 : undefined} adjustsFontSizeToFit={fixed} maxFontSizeMultiplier={fixed ? 1.4 : undefined} style={{ color: primary ? ON_ORANGE : t.text, fontWeight: '700', fontSize: 16, textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: t.muted, fontSize: 13, fontWeight: '600' }}>{props.label}</Text>
      <TextInput
        accessibilityLabel={props.label}
        placeholderTextColor={t.muted}
        {...props}
        style={{
          minHeight: 48, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1,
          borderColor: t.line, backgroundColor: t.surface, color: t.text, fontSize: 16,
        }}
      />
    </View>
  );
}

/** A row of mutually exclusive choices (division, gender match, role). */
export function Choice<T extends string>({
  label, options, value, onChange,
}: { label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: t.muted, fontSize: 13, fontWeight: '600' }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map(([v, text]) => (
          <Pressable
            key={v}
            accessibilityRole="radio"
            accessibilityState={{ selected: v === value }}
            onPress={() => onChange(v)}
            style={{
              minHeight: 44, paddingHorizontal: 14, borderRadius: 12, justifyContent: 'center',
              backgroundColor: v === value ? t.chipBlue : t.surface, borderWidth: 1,
              borderColor: v === value ? t.link : t.line,
            }}
          >
            <Text style={{ color: t.text, fontWeight: '600' }}>{text}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

type MenuProps = {
  title: string; message?: string; items: Array<{ label: string; selected?: boolean; destructive?: boolean; onPress: () => void }>; onClose: () => void;
};
const menuLabel = (x: MenuProps['items'][number]) => (x.selected ? `✓ ${x.label}` : x.label);

// The system's own sheet: VoiceOver finds nothing in a React Native Modal the second time it opens (0.81, new architecture).
function SystemMenu({ title, message, items, onClose }: MenuProps) {
  useEffect(() => {
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title, message,
        options: [...items.map(menuLabel), 'Cancel'],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: items.flatMap((x, i) => (x.destructive ? [i] : [])),
      },
      (i) => {
        onClose();
        items[i]?.onPress();
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opens once, when the menu is rendered
  }, []);
  return null;
}

function AndroidMenu({ title, message, items, onClose }: MenuProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)', paddingTop: insets.top + 24 }}>
        <Pressable accessible={false} onPress={onClose} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
        <ScrollView
          style={{ flexGrow: 0, alignSelf: 'center', width: '100%', maxWidth: 520, backgroundColor: t.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20 }}
          contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20, gap: 8 }}
        >
          <Text accessibilityRole="header" style={{ color: t.text, fontSize: 20, fontWeight: '700' }}>{title}</Text>
          {message && <Text style={{ color: t.muted, fontSize: 15 }}>{message}</Text>}
          {items.map((x, i) => <Button key={i} label={menuLabel(x)} onPress={() => { onClose(); x.onPress(); }} />)}
          <Button label="Cancel" onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

/** A list of actions, open for as long as it is rendered. Not an Alert: Android shows only three of an alert's buttons. */
export const Menu = Platform.OS === 'ios' ? SystemMenu : AndroidMenu;

export function Notice({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text accessibilityRole="alert" style={{ color: t.text, fontWeight: '700' }}>{children}</Text>;
}

export function Loading() {
  const t = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
      <ActivityIndicator color={t.link} />
    </View>
  );
}

/** A request that never reached the server becomes an ordinary error, for screens with no saved copy to fall back on. */
export const orOffline = <T,>(request: Promise<T>) =>
  request.catch((): { data?: undefined; error: { error: string } } => ({ error: { error: 'No signal. Try again when you’re back online.' } }));

/** Message from an openapi-fetch error body. */
export const apiError = (e: unknown) => {
  const err = (e as { error?: string })?.error;
  return err === 'validation' ? 'Check the fields and try again.' : (err ?? 'Something went wrong.');
};

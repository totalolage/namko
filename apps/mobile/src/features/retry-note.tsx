import { View } from "react-native";
import { t } from "../locale";
import { Button } from "../ui/button";
import { Note } from "../ui/note";

/** A server screen that could not load, with a way to try again. */
export function RetryNote({
  title,
  body,
  pending,
  onRetry,
}: {
  readonly title: string;
  readonly body: string;
  readonly pending: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <Note body={body} icon="cloud" title={title} tone="warn">
      <View className="flex-row">
        <Button
          disabled={pending}
          label={t("Zkusit znovu", "Спробувати ще раз")}
          onPress={onRetry}
          size="fit"
          variant="retry"
        />
      </View>
    </Note>
  );
}

import { t } from "../locale";

/** The spoken label of a shopping row, named for what a tap does to its purchase circle. */
export const checkLabel = ({
  name,
  checked,
}: {
  readonly name: string;
  readonly checked: boolean;
}) =>
  checked ? t(`Vrátit ${name}`, `Повернути ${name}`) : t(`Koupeno ${name}`, `Куплено ${name}`);

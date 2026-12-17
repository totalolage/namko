import * as Arr from "effect/Array";
import { useState } from "react";
import { View } from "react-native";
import { t } from "../../locale";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Field } from "../../ui/field";
import { Pair } from "../../ui/layout";
import { Section } from "../../ui/rows";
import { Text } from "../../ui/text";
import { freshId } from "../ids";
import { useHousehold } from "../session/hooks";
import { toTaste } from "../units/units";
import { ingredientSuggestions, nameSuggestions } from "./new-ingredient";
import { NewIngredientSheet } from "./new-ingredient-sheet";
import {
  chosen,
  type IngredientDraft,
  type RecipeDraft,
  rowQuery,
  searched,
  withFresh,
  withNewRow,
  withRow,
} from "./plan";
import { UnitField } from "./unit-field";

type Update = (change: (draft: RecipeDraft) => RecipeDraft) => void;

function IngredientFields(props: {
  readonly draft: IngredientDraft;
  readonly fresh: RecipeDraft["fresh"];
  readonly onChange: (change: (line: IngredientDraft) => IngredientDraft) => void;
  readonly createNew: (name: string) => void;
}) {
  const { draft, onChange } = props;
  const { list } = useHousehold();
  return (
    <Section>
      <Field
        accessory={
          <Checkbox
            checked={draft.toTaste}
            label={toTaste()}
            onChange={(checked) => onChange((line) => ({ ...line, toTaste: checked }))}
          />
        }
        dropdown
        label={t("Surovina", "Інгредієнт")}
        onChangeText={(name) => onChange(searched(name))}
        placeholder={t("Vyhledat nebo přidat", "Знайти або додати")}
        suggestions={() =>
          nameSuggestions({
            ...ingredientSuggestions({
              query: rowQuery(draft),
              catalog: list.catalog,
              fresh: props.fresh ?? [],
            }),
            choose: (match) => onChange(chosen(match)),
            createNew: props.createNew,
          })
        }
        value={draft.name}
      />
      {!draft.toTaste && (
        <Pair>
          <View className="flex-1 basis-28">
            <Field
              keyboard="decimal"
              label={t("Množství", "Кількість")}
              onChangeText={(amount) => onChange((line) => ({ ...line, amount }))}
              placeholder={t("Volitelné", "Необов’язково")}
              value={draft.amount}
            />
          </View>
          <View className="flex-1 basis-40">
            <UnitField
              amount={draft.amount}
              onChange={(unit) => onChange((line) => ({ ...line, unit }))}
              unit={draft.unit}
            />
          </View>
        </Pair>
      )}
    </Section>
  );
}

const rowUpdate =
  (update: Update, index: number) => (edit: (line: IngredientDraft) => IngredientDraft) =>
    update(withRow({ index, edit }));

/** The row whose typed name is being created. */
interface Creating {
  readonly index: number;
  readonly query: string;
}

/** Stages the created item on its row, or chooses the existing one the name turned out to be. */
function CreateSheet(props: {
  readonly creating: Creating;
  readonly fresh: RecipeDraft["fresh"];
  readonly update: Update;
  readonly close: () => void;
}) {
  const { creating, update, close } = props;
  const { list } = useHousehold();
  return (
    <NewIngredientSheet
      catalog={list.catalog}
      fresh={props.fresh ?? []}
      id={freshId}
      onCancel={close}
      onCreate={(fresh) => {
        update(withFresh({ index: creating.index, fresh }));
        close();
      }}
      onExisting={(match) => {
        rowUpdate(update, creating.index)(chosen(match));
        close();
      }}
      query={creating.query}
    />
  );
}

/**
 * The recipe's ingredient rows. Each row names a household item chosen from the search or one
 * created in a sheet; the editor never renames an item or changes its photo.
 */
export function IngredientList(props: { readonly draft: RecipeDraft; readonly update: Update }) {
  const { draft, update } = props;
  const [creating, setCreating] = useState<Creating | undefined>(undefined);
  return (
    <>
      <Text variant="title">{t("Suroviny", "Інгредієнти")}</Text>
      {Arr.map(draft.ingredients, (ingredient, index) => (
        <IngredientFields
          createNew={(query) => setCreating({ index, query })}
          draft={ingredient}
          fresh={draft.fresh}
          key={String(index)}
          onChange={rowUpdate(update, index)}
        />
      ))}
      <Button
        label={t("+ Další surovina", "+ Ще інгредієнт")}
        onPress={() => update(withNewRow)}
        variant="plain"
      />
      {creating !== undefined && (
        <CreateSheet
          close={() => setCreating(undefined)}
          creating={creating}
          fresh={draft.fresh}
          update={update}
        />
      )}
    </>
  );
}

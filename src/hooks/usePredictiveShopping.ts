import { useState, useMemo, useCallback } from "react";
import { useShoppingList } from "./useShoppingList";
import { useStock } from "./useStock";
import {
  generatePredictiveSuggestions,
  PredictiveSuggestion,
  getPurchaseHistory,
} from "@/lib/shopping-predictive";
import { useToast } from "./use-toast";

export const usePredictiveShopping = () => {
  const { items, addSmartItem, addItems } = useShoppingList();
  const { stock } = useStock();
  const { toast } = useToast();

  const [dismissedNames, setDismissedNames] = useState<string[]>([]);
  const [addingName, setAddingName] = useState<string | null>(null);

  const suggestions = useMemo(() => {
    const history = getPurchaseHistory();
    const rawSuggestions = generatePredictiveSuggestions({
      shoppingListItems: items,
      stockItems: stock,
      history,
    });

    return rawSuggestions.filter(
      (s) => !dismissedNames.includes(s.name.toLowerCase())
    );
  }, [items, stock, dismissedNames]);

  const addSuggestion = useCallback(
    async (suggestion: PredictiveSuggestion) => {
      setAddingName(suggestion.name);
      const { error } = await addSmartItem(suggestion.name);
      setAddingName(null);

      if (error) {
        toast({
          title: "Erreur",
          description: `Impossible d'ajouter ${suggestion.name}`,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Ajouté à la liste",
          description: `${suggestion.name} a été ajouté à votre liste de courses.`,
        });
      }
    },
    [addSmartItem, toast]
  );

  const addAllSuggestions = useCallback(async () => {
    if (suggestions.length === 0) return;

    const itemsToAdd = suggestions.map((s) => ({
      name: s.name,
      quantity: 1,
    }));

    const { error } = await addItems(itemsToAdd);

    if (error) {
      toast({
        title: "Erreur",
        description: "Impossible d'ajouter les suggestions.",
        variant: "destructive",
      });
    } else {
      toast({
        title: "Suggestions ajoutées",
        description: `${itemsToAdd.length} article(s) ajouté(s) à votre liste.`,
      });
    }
  }, [suggestions, addItems, toast]);

  const dismissSuggestion = useCallback((name: string) => {
    setDismissedNames((prev) => [...prev, name.toLowerCase()]);
  }, []);

  return {
    suggestions,
    addSuggestion,
    addAllSuggestions,
    dismissSuggestion,
    addingName,
  };
};

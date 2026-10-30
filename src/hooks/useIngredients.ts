import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Ingredient, IngredientCategory } from '@/types/database';

export const INGREDIENTS_QUERY_KEY = ['ingredients'] as const;

export const useIngredients = () => {
  const queryClient = useQueryClient();

  const { data: ingredients = [], isLoading: loading, error } = useQuery({
    queryKey: INGREDIENTS_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ingredients')
        .select('*')
        .order('name');

      if (error) throw error;
      return data as Ingredient[];
    },
    staleTime: (query) => (query.state.data && query.state.data.length > 0 ? 1000 * 60 * 60 * 24 : 0),
    gcTime: 1000 * 60 * 60 * 24, // 24 hours
  });

  const searchIngredients = async (query: string) => {
    try {
      const { data, error } = await supabase
        .rpc('search_ingredients_with_synonyms', { _query: query });

      if (error) {
        return { data: null, error: error as unknown as Error };
      }
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err as Error };
    }
  };

  const getOrCreateIngredientMutation = useMutation({
    mutationFn: async ({ name, category }: { name: string; category?: IngredientCategory }) => {
      const trimmedName = name.trim();
      const { data, error } = await supabase
        .rpc('get_or_create_ingredient', {
          _name: trimmedName,
          _category: category || 'autre'
        })
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: INGREDIENTS_QUERY_KEY });
    },
  });

  const getOrCreateIngredient = async (name: string, category?: IngredientCategory) => {
    try {
      const data = await getOrCreateIngredientMutation.mutateAsync({ name, category });
      return { data, error: null };
    } catch (err) {
      return { data: null, error: err as Error };
    }
  };

  return {
    ingredients,
    loading,
    error: error as Error | null,
    searchIngredients,
    getOrCreateIngredient,
    refetch: () => queryClient.invalidateQueries({ queryKey: INGREDIENTS_QUERY_KEY })
  };
};

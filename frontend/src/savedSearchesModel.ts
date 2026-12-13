import type {CatalogueFilters} from './catalogueModel';

export type SavedSearchFilters=Omit<CatalogueFilters,'page'>;
export type SavedSearch={id:string;name:string;filters:Partial<SavedSearchFilters>};
export type SavedSearchList={searches:SavedSearch[];limit:number};
export const savedSearchEndpoint='/me/saved-searches';

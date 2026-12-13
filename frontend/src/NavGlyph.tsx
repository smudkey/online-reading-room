import type {LucideIcon} from 'lucide-react';
import './navGlyph.css';

export type NavTone='library'|'shelves'|'notes'|'stats'|'settings'|'favorite'|'wish'|'archive'|'filter'|'neutral';

export default function NavGlyph({icon:Icon,tone}:{icon:LucideIcon;tone:NavTone}){
 return <span className="nav-glyph" data-tone={tone} aria-hidden="true"><Icon size={17} strokeWidth={2}/></span>;
}

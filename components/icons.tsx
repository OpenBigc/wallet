import { Image, Text, View } from 'nsh';
import { categorySymbol } from '../constants';
import UtensilsIcon from '../assets/icons/Utensils.svg';
import BusIcon from '../assets/icons/Bus.svg';
import ShoppingBagIcon from '../assets/icons/ShoppingBag.svg';
import HomeIcon from '../assets/icons/Home.svg';
import ClapperboardIcon from '../assets/icons/Clapperboard.svg';
import BriefcaseIcon from '../assets/icons/Briefcase.svg';
import DollarSignIcon from '../assets/icons/DollarSign.svg';
import PiggyBankIcon from '../assets/icons/PiggyBank.svg';
import BadgeDollarSignIcon from '../assets/icons/BadgeDollarSign.svg';
import ReceiptTextIcon from '../assets/icons/ReceiptText.svg';
import HandCoinsIcon from '../assets/icons/HandCoins.svg';
import LandmarkIcon from '../assets/icons/Landmark.svg';
import HeartPulseIcon from '../assets/icons/HeartPulse.svg';
import GraduationCapIcon from '../assets/icons/GraduationCap.svg';
import DumbbellIcon from '../assets/icons/Dumbbell.svg';
import StarIcon from '../assets/icons/Star.svg';
import GiftIcon from '../assets/icons/Gift.svg';
import CoffeeIcon from '../assets/icons/Coffee.svg';
import SmartphoneIcon from '../assets/icons/Smartphone.svg';
import PawPrintIcon from '../assets/icons/PawPrint.svg';
import ShieldCheckIcon from '../assets/icons/ShieldCheck.svg';
import LuggageIcon from '../assets/icons/Luggage.svg';
import MoreHorizontalIcon from '../assets/icons/MoreHorizontal.svg';
import BookIcon from '../assets/icons/book.svg';
import StatsIcon from '../assets/icons/stats.svg';
import WalletIcon from '../assets/icons/wallet.svg';
import SettingsIcon from '../assets/icons/settings.svg';
const sources: Record<string, import('nsh').ImageAsset> = {
  Utensils:UtensilsIcon,
  Bus:BusIcon,
  ShoppingBag:ShoppingBagIcon,
  Home:HomeIcon,
  Clapperboard:ClapperboardIcon,
  Briefcase:BriefcaseIcon,
  DollarSign:DollarSignIcon,
  PiggyBank:PiggyBankIcon,
  BadgeDollarSign:BadgeDollarSignIcon,
  ReceiptText:ReceiptTextIcon,
  HandCoins:HandCoinsIcon,
  Landmark:LandmarkIcon,
  HeartPulse:HeartPulseIcon,
  GraduationCap:GraduationCapIcon,
  Dumbbell:DumbbellIcon,
  Star:StarIcon,
  Gift:GiftIcon,
  Coffee:CoffeeIcon,
  Smartphone:SmartphoneIcon,
  PawPrint:PawPrintIcon,
  ShieldCheck:ShieldCheckIcon,
  Luggage:LuggageIcon,
  MoreHorizontal:MoreHorizontalIcon,
};
export function CategoryIcon(p:{name:string;size?:number;color?:string}) {
  const source=sources[p.name];
  return source ? <Image src={source.url} class="shrink-0" style={{width:p.size||24,height:p.size||24,tintColor:p.color||'#09090b'}}/> :
    <Text class="text-center">{categorySymbol(p.name)}</Text>;
}
export function Mark(p:{name:'book'|'stats'|'wallet'|'settings';active:boolean}) {
  const glyph={book:'▤',stats:'◷',wallet:'▣',settings:'⚙'}[p.name];
  const svg={book:BookIcon.url,stats:StatsIcon.url,wallet:WalletIcon.url,settings:SettingsIcon.url}[p.name];
  return <Image accessibilityLabel={glyph} src={svg} class="size-6" style={{tintColor:p.active?'#09090b':'#52525b'}}/>;
}

/** Interface icons in one place: line controls that inherit text colour. */
import { forwardRef } from 'react'
import type { KubaiIconComponent, KubaiIconProps } from 'kubai-icons-react'
import * as Kubai from 'kubai-icons-react'
import * as Line from 'kubai-icons-react/line'

function control(Component: KubaiIconComponent): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, ref) => (
    <Component ref={ref} trigger="parent" strokeWidth={1.75} {...props} />
  ))
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

type Group = 'chat' | 'voice' | 'work' | 'people' | 'time' | 'system' | 'danger'

function tinted(Component: KubaiIconComponent, group: Group): KubaiIconComponent {
  const Icon = forwardRef<SVGSVGElement, KubaiIconProps>((props, forwarded) => (
    <Component ref={forwarded} trigger="parent" color={`var(--icon-${group})`} {...props} />
  ))
  Icon.displayName = Component.displayName
  return Icon as KubaiIconComponent
}

export const Check = control(Line.Check)
export const ChevronDown = control(Line.ChevronDown)
export const ChevronLeft = control(Line.ChevronLeft)
export const ChevronRight = control(Line.ChevronRight)
export const CircleAlert = control(Line.CircleAlert)
export const Download = control(Line.Download)
export const History = control(Line.History)
export const HomeTint = tinted(Kubai.Home, 'work')
export const LiveTint = tinted(Kubai.Radio, 'chat')
export const VoicesTint = tinted(Kubai.Volume, 'voice')
export const HistoryTint = tinted(Kubai.History, 'time')
export const SettingsTint = tinted(Kubai.Settings, 'system')
export const Home = control(Line.Home)
export const Info = control(Line.Info)
export const KeyRound = control(Line.KeyRound)
export const LoaderCircle = control(Line.LoaderCircle)
export const Mic = control(Line.Mic)
export const MicOff = control(Line.MicOff)
export const Moon = control(Line.Moon)
export const Pause = control(Line.Pause)
export const Pencil = control(Line.Pencil)
export const Play = control(Line.Play)
export const Radio = control(Line.Radio)
export const Repeat = control(Line.Repeat)
export const Plus = control(Line.Plus)
export const Search = control(Line.Search)
export const Settings = control(Line.Settings)
export const Sliders = control(Line.Sliders)
export const Sparkles = control(Line.Sparkles)
export const Square = control(Line.Square)
export const Star = control(Line.Star)
export const Sun = control(Line.Sun)
export const Trash = control(Line.Trash)
export const Upload = control(Line.Upload)
export const Volume2 = control(Line.Volume2)
export const X = control(Line.X)
